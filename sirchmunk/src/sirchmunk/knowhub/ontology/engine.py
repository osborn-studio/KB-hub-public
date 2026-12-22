"""Bounded OWLAPI candidate computation; KnowHub alone owns committed versions."""
from __future__ import annotations
import hashlib
import json
import os
import subprocess
import threading
import uuid
import httpx
from ..store import ApiError

_slot=threading.BoundedSemaphore(1)

class Engine:
    def __init__(self):
        self.image=os.getenv('KNOWHUB_ONTOLOGY_ENGINE_IMAGE','knowhub-ontology-engine:20261030')
        self.endpoint=os.getenv('KNOWHUB_ONTOLOGY_ENGINE_URL','')
        self.timeout=int(os.getenv('KNOWHUB_ONTOLOGY_TIMEOUT','35'))
        self.max_bytes=int(os.getenv('KNOWHUB_ONTOLOGY_MAX_BYTES','1048576'))

    def _http(self, payload):
        with httpx.stream('POST',self.endpoint,content=payload,
                          headers={'Content-Type':'application/json'},timeout=self.timeout,trust_env=False) as response:
            if response.status_code==429:
                raise ApiError('BUSY','另一个本体操作正在运行，请稍后重试',429)
            if response.status_code!=200:
                raise ApiError('ENGINE_UNAVAILABLE','本体引擎未就绪，请检查引擎服务',503)
            data=bytearray()
            for chunk in response.iter_bytes():
                data.extend(chunk)
                if len(data)>self.max_bytes*8:
                    raise ApiError('ENGINE_PROTOCOL','本体引擎返回过大，当前版本未修改',503)
            return bytes(data)

    def run(self,content='',action='snapshot',edit=None):
        if len(content.encode('utf-8'))>self.max_bytes:
            raise ApiError('TOO_LARGE','本体超过当前大小限制',413)
        if not _slot.acquire(timeout=1):
            raise ApiError('BUSY','另一个本体操作正在运行，请稍后重试',429)
        name='kh-ontology-'+uuid.uuid4().hex
        try:
            command=['docker','run','--rm','-i','--name',name,'--network','none','--read-only',
                     '--cap-drop','ALL','--security-opt','no-new-privileges','--memory','384m',
                     '--cpus','1','--pids-limit','64','--tmpfs','/tmp:rw,noexec,nosuid,size=16m',self.image]
            payload=json.dumps({'protocol':1,'content':content,'action':action,'edit':edit},ensure_ascii=False)
            if self.endpoint:
                output=self._http(payload.encode('utf-8'))
            else:
                result=subprocess.run(command,input=payload.encode('utf-8'),capture_output=True,timeout=self.timeout,
                                      creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
                if result.returncode:
                    raise ApiError('ENGINE_UNAVAILABLE','本体引擎未就绪，请确认Docker已启动及插件引擎已构建',503)
                output=result.stdout
            try:
                value=json.loads(output)
            except (ValueError,UnicodeDecodeError):
                raise ApiError('ENGINE_PROTOCOL','本体引擎返回异常，当前版本未修改',503)
            if not isinstance(value,dict):
                raise ApiError('ENGINE_PROTOCOL','本体引擎返回异常，当前版本未修改',503)
            if not value.get('ok'):
                raise ApiError('INVALID_ONTOLOGY',value.get('message','本体操作失败'),422)
            if value.get('protocol')!=1:
                raise ApiError('ENGINE_PROTOCOL','本体引擎协议版本不匹配',503)
            if not isinstance(value.get('content'),str):
                raise ApiError('ENGINE_PROTOCOL','本体引擎快照无效，当前版本未修改',503)
            body=value['content'].encode('utf-8')
            if len(body)>self.max_bytes or hashlib.sha256(body).hexdigest()!=value.get('sha256'):
                raise ApiError('ENGINE_PROTOCOL','本体快照校验失败，当前版本未修改',503)
            return value
        except (subprocess.TimeoutExpired,httpx.TimeoutException):
            raise ApiError('ENGINE_TIMEOUT','本体操作超时，当前版本未修改，请稍后重试',503)
        except (OSError,httpx.HTTPError):
            raise ApiError('ENGINE_UNAVAILABLE','本体引擎不可用，请检查Docker运行状态',503)
        finally:
            if not self.endpoint:
                try:
                    subprocess.run(['docker','rm','-f',name],capture_output=True,timeout=8,
                                   creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
                except (OSError,subprocess.TimeoutExpired):
                    pass
            _slot.release()
