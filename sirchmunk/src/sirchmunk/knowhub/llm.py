"""OpenAI-compatible model transport with immutable settings and durable usage."""
from __future__ import annotations
import asyncio
import json
import os
import time
import httpx
from .store import ApiError, now, uid
from .secrets import decrypt_key
from .usage_receipts import normalize_usage, save_receipt


class ModelGateway:
    def __init__(self, store, transport=None):
        self.store, self.transport = store, transport

    def snapshot(self, purpose: str) -> dict:
        row = self.store.one('SELECT m.* FROM model_bindings b JOIN models m ON m.id=b.model_id WHERE b.purpose=?', (purpose,))
        if not row or not row['enabled'] or not row['key_cipher']:
            raise ApiError('MODEL_NOT_CONFIGURED', '当前用途未配置可用模型，请联系管理员', 503)
        return {key: row[key] for key in ('id','version','base_url','model','key_cipher','provider')}

    def _prepare(self, user, purpose, task_id, snapshot):
        current = self.store.current_user(user)
        if not current.get('active'):
            raise ApiError('MODEL_FORBIDDEN', '账号已停用，无法使用公司共享模型', 403)
        config = dict(snapshot or self.snapshot(purpose))
        key = config.get('api_key') or decrypt_key(self.store, config.get('key_cipher',''))
        if not key:
            raise ApiError('MODEL_NOT_CONFIGURED', '模型密钥未配置', 503)
        call_id = uid('call')
        self.store.execute('INSERT INTO usage(id,call_id,user_id,model_id,model,config_version,purpose,task_id,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
                           (uid('use'),call_id,user['id'],config.get('id'),config['model'],config.get('version'),purpose,task_id,'running',now()))
        self.store.runtime_log('model','info','MODEL_STARTED','开始调用模型',task_id=task_id,call_id=call_id,
                               details={'model':config['model'],'purpose':purpose,'config_version':config.get('version')})
        return config, key, call_id

    @staticmethod
    def _usage(value):
        return normalize_usage(value)

    def _finish(self, call_id, status, usage):
        self.store.execute('UPDATE usage SET input_tokens=?,output_tokens=?,total_tokens=?,status=?,completed_at=? WHERE call_id=?',
                           (usage['input_tokens'],usage['output_tokens'],usage['total_tokens'],status,now(),call_id))
        if status in ('completed','cancelled'):
            row=self.store.one('SELECT task_id,purpose,model FROM usage WHERE call_id=?',(call_id,))
            self.store.runtime_log('model','info' if status=='completed' else 'warning','MODEL_'+status.upper(),
                                   '模型调用完成' if status=='completed' else '模型调用已取消',task_id=row['task_id'],call_id=call_id,
                                   details={'purpose':row['purpose'],'model':row['model']})

    def _record_error(self, exc, call_id, purpose, config, task_id, cause=None):
        exc.call_id = call_id
        self.store.runtime_log('model','error',exc.code,exc.message,task_id=task_id,call_id=call_id,
                               details={'model':config['model'],'purpose':purpose,'http_status':getattr(exc,'upstream_status',exc.status),'exception_type':type(cause).__name__ if cause else exc.code})
        return exc

    @staticmethod
    def _http_error(response):
        code = response.status_code
        if code in (401,403):
            error=ApiError('MODEL_AUTH_FAILED','模型认证失败，请检查管理员配置',502)
        elif code == 429:
            error=ApiError('MODEL_RATE_LIMIT','模型服务请求过多，请稍后重试',429)
        elif code in (400,404,422):
            error=ApiError('MODEL_REQUEST_REJECTED',f'模型接口或请求配置不兼容（HTTP {code}），请检查模型配置',502)
        else:
            error=ApiError('MODEL_UNAVAILABLE',f'模型服务暂不可用（HTTP {code}）',502)
        error.upstream_status=code
        return error

    def _client(self):
        timeout = max(5, float(os.getenv('KNOWHUB_MODEL_TIMEOUT','90')))
        # Windows system proxy settings are inherited by httpx even without
        # HTTP_PROXY. Desktop browser proxies can return their own 502s; model
        # transport uses a direct route unless the deployment opts into proxies.
        trust_env=os.getenv('KNOWHUB_MODEL_TRUST_ENV','0').strip().lower() in ('1','true','yes')
        return httpx.AsyncClient(timeout=httpx.Timeout(timeout,connect=min(15,timeout)),transport=self.transport,
                                 follow_redirects=False,trust_env=trust_env)

    @staticmethod
    def _reasoning_options(config=None):
        # Opt in only for providers supporting this field; absent keeps their defaults.
        effort = os.getenv('KNOWHUB_MODEL_REASONING_EFFORT', '').strip()
        options = {'reasoning_effort': effort} if effort else {}
        # Opt-in is pinned to both gateway and model. Switching providers must
        # never accidentally send an unsupported vendor extension.
        try:
            profiles = json.loads(os.getenv('KNOWHUB_MODEL_PROFILES', '[]'))
        except ValueError:
            profiles = []
        for profile in profiles if isinstance(profiles, list) else []:
            if (isinstance(profile, dict) and config and isinstance(profile.get('base_url'),str) and
                isinstance(config.get('base_url'),str) and
                profile.get('provider','openai')==config.get('provider','openai') and
                profile.get('base_url', '').rstrip('/') == config['base_url'].rstrip('/') and
                profile.get('model') == config['model'] and profile.get('thinking') in ('enabled','disabled')):
                options['thinking'] = {'type': profile['thinking']}
                break
        return options

    async def complete(self, user, purpose, messages, task_id=None, snapshot=None, options=None):
        # Native retrieval uses non-streaming calls too. Recover transient transport
        # failures here without changing the model or restarting the search pipeline.
        config = dict(snapshot or self.snapshot(purpose))
        loop = asyncio.get_running_loop()
        deadline = loop.time() + max(5, float(os.getenv('KNOWHUB_MODEL_TIMEOUT','90')))
        for attempt in range(self._attempts()):
            try:
                return await self._complete_once(user,purpose,messages,task_id,config,options,
                                                 budget=max(0,deadline-loop.time()))
            except ApiError as exc:
                delay = self._retry_delay(exc,attempt,deadline)
                if delay is None:
                    raise
                self._log_retry(exc,attempt,purpose,task_id)
                await asyncio.sleep(delay)

    @staticmethod
    def _attempts():
        return max(1,min(5,int(os.getenv('KNOWHUB_MODEL_MAX_ATTEMPTS','2'))))

    def _retry_delay(self, exc, attempt, deadline):
        transient={'MODEL_UNAVAILABLE','MODEL_RESPONSE_INVALID','MODEL_STREAM_INTERRUPTED','MODEL_STREAM_FAILED'}
        # A connection timeout happens before a request reaches the provider.
        # Read/generation timeouts may have billed work and must not be replayed.
        connect_timeout = exc.code == 'MODEL_TIMEOUT' and isinstance(exc.__cause__, httpx.ConnectTimeout)
        if (exc.code not in transient and not connect_timeout) or attempt+1 >= self._attempts():
            return None
        upstream=getattr(exc,'upstream_status',None)
        if upstream is not None and upstream not in (500,502,503,504):
            return None
        delay=max(0,float(os.getenv('KNOWHUB_MODEL_RETRY_DELAY','1')))*(2**attempt)
        # Backoff is part of the original deadline, with time left for a call.
        return delay if deadline-asyncio.get_running_loop().time() > delay+1 else None

    def _log_retry(self, exc, attempt, purpose, task_id):
        self.store.runtime_log('model','warning','MODEL_RETRY','尚未输出答案，临时模型故障自动重试',task_id=task_id,
                               call_id=getattr(exc,'call_id',None),details={'attempt':attempt+2,'purpose':purpose})

    async def _complete_once(self, user, purpose, messages, task_id=None, snapshot=None, options=None, budget=None):
        config, key, call_id = self._prepare(user,purpose,task_id,snapshot)
        usage, status = self._usage(None), 'failed'
        started=time.monotonic()
        raw_usage, receipt_id, finish_reason = None, None, None
        try:
            async with self._client() as client:
                response = await asyncio.wait_for(
                    client.post(config['base_url'].rstrip('/')+'/chat/completions',headers={'Authorization':'Bearer '+key},
                                json={'model':config['model'],'messages':messages,'stream':False,**self._reasoning_options(config),
                                      'max_tokens':int(os.getenv('KNOWHUB_MODEL_MAX_OUTPUT_TOKENS','4096')),
                                      **{k:v for k,v in (options or {}).items() if k in ('max_tokens','temperature','response_format')}}),
                    timeout=min(client.timeout.read,budget if budget is not None else client.timeout.read))
                if response.status_code >= 400:
                    try:
                        raw_usage=response.json().get('usage')
                        usage=self._usage(raw_usage)
                    except (ValueError,AttributeError):
                        pass
                    raise self._http_error(response)
                data=response.json()
                raw_usage=data.get('usage')
                receipt_id=data.get('id')
                usage=self._usage(raw_usage)
                finish_reason=data['choices'][0].get('finish_reason')
                if finish_reason == 'length':
                    raise ApiError('MODEL_OUTPUT_TRUNCATED','模型输出达到长度预算，请缩小问题范围后重试',502)
                content=data['choices'][0]['message'].get('content') or ''
                if not isinstance(content,str) or not content.strip():
                    raise ValueError('invalid content')
                status='completed'
                return {'content':content,'usage':usage,'call_id':call_id}
        except asyncio.CancelledError:
            status='cancelled'
            raise
        except ApiError as exc:
            self._record_error(exc,call_id,purpose,config,task_id)
            raise
        except (httpx.TimeoutException, asyncio.TimeoutError) as cause:
            message = '模型连接超时，请稍后重试' if isinstance(cause,httpx.ConnectTimeout) else '模型响应超时，请重试'
            raise self._record_error(ApiError('MODEL_TIMEOUT',message,504),call_id,purpose,config,task_id,cause=cause) from cause
        except (httpx.HTTPError,ValueError,KeyError,IndexError,TypeError) as cause:
            raise self._record_error(ApiError('MODEL_RESPONSE_INVALID','模型连接或响应异常，请检查配置后重试',502),call_id,purpose,config,task_id,cause=cause)
        finally:
            self._finish(call_id,status,usage)
            save_receipt(self.store,call_id,raw_usage,receipt_id,finish_reason,
                         round((time.monotonic()-started)*1000),(options or {}).get('_phase',purpose))

    async def stream(self, user, purpose, messages, task_id=None, snapshot=None):
        # Retry only before releasing answer text, within the original total deadline.
        loop=asyncio.get_running_loop()
        deadline=loop.time()+max(5,float(os.getenv('KNOWHUB_MODEL_TIMEOUT','90')))
        config=dict(snapshot or self.snapshot(purpose))
        emitted=False
        for attempt in range(self._attempts()):
            try:
                async for chunk in self._stream_once(user,purpose,messages,task_id,config,budget=max(0,deadline-loop.time())):
                    if chunk['type']=='delta': emitted=True
                    yield chunk
                return
            except ApiError as exc:
                delay=self._retry_delay(exc,attempt,deadline)
                if emitted or delay is None:
                    raise
                self._log_retry(exc,attempt,purpose,task_id)
                yield {'type':'status','message':'模型连接暂时异常，正在重试…'}
                await asyncio.sleep(delay)

    async def _stream_once(self, user, purpose, messages, task_id=None, snapshot=None, budget=None):
        config, key, call_id = self._prepare(user,purpose,task_id,snapshot)
        usage,status=self._usage(None),'failed'
        started=time.monotonic()
        raw_usage,receipt_id,finish_reason=None,None,None
        try:
            async with self._client() as client:
                # HTTP read timeouts restart on every keepalive byte. Bound the
                # whole provider call as well, including headers and empty SSEs.
                loop = asyncio.get_running_loop()
                deadline = loop.time() + min(client.timeout.read,budget if budget is not None else client.timeout.read)
                request = client.build_request('POST',config['base_url'].rstrip('/')+'/chat/completions',headers={'Authorization':'Bearer '+key},
                                               json={'model':config['model'],'messages':messages,'stream':True,'stream_options':{'include_usage':True},
                                                     'max_tokens':int(os.getenv('KNOWHUB_MODEL_MAX_OUTPUT_TOKENS','4096')),**self._reasoning_options(config)})
                response = await asyncio.wait_for(client.send(request,stream=True),timeout=max(0,deadline-loop.time()))
                try:
                    if response.status_code>=400:
                        await asyncio.wait_for(response.aread(),timeout=max(0,deadline-loop.time()))
                        try:
                            raw_usage=response.json().get('usage')
                            usage=self._usage(raw_usage)
                        except (ValueError,AttributeError):
                            pass
                        raise self._http_error(response)
                    finished=False
                    lines = response.aiter_lines()
                    while True:
                        try:
                            line = await asyncio.wait_for(lines.__anext__(),timeout=max(0,deadline-loop.time()))
                        except StopAsyncIteration:
                            break
                        if not line.startswith('data:'):
                            continue
                        raw=line[5:].strip()
                        if raw=='[DONE]':
                            finished=True
                            break
                        if not raw:
                            continue
                        data=json.loads(raw)
                        receipt_id=data.get('id') or receipt_id
                        if data.get('usage') is not None:
                            raw_usage=data['usage']
                            usage=self._usage(raw_usage)
                        if data.get('error'):
                            raise ApiError('MODEL_STREAM_FAILED','模型服务未能完成回答',502)
                        for choice in data.get('choices',[]):
                            delta=choice.get('delta',{}).get('content')
                            if isinstance(delta,str) and delta:
                                yield {'type':'delta','text':delta}
                            if choice.get('finish_reason') is not None:
                                finished=True
                                finish_reason=choice['finish_reason']
                    if finish_reason == 'length':
                        raise ApiError('MODEL_OUTPUT_TRUNCATED','回答达到输出长度预算，已收到内容保留，请缩小问题后重试',502)
                    if not finished:
                        raise ApiError('MODEL_STREAM_INTERRUPTED','模型连接提前中断，已收到内容保留',502)
                    status='completed'
                    yield {'type':'usage','usage':usage,'call_id':call_id}
                finally:
                    await response.aclose()
        except (asyncio.CancelledError,GeneratorExit):
            status='cancelled'
            raise
        except ApiError as exc:
            self._record_error(exc,call_id,purpose,config,task_id)
            raise
        except (httpx.TimeoutException, asyncio.TimeoutError) as cause:
            message = '模型连接超时，请稍后重试' if isinstance(cause,httpx.ConnectTimeout) else '模型响应超时，已收到内容保留'
            raise self._record_error(ApiError('MODEL_TIMEOUT',message,504),call_id,purpose,config,task_id,cause=cause) from cause
        except (httpx.HTTPError,ValueError,KeyError,TypeError) as cause:
            raise self._record_error(ApiError('MODEL_RESPONSE_INVALID','模型连接或响应异常，已收到内容保留',502),call_id,purpose,config,task_id,cause=cause)
        finally:
            self._finish(call_id,status,usage)
            save_receipt(self.store,call_id,raw_usage,receipt_id,finish_reason,
                         round((time.monotonic()-started)*1000),'final_answer' if purpose=='qa' else purpose)
