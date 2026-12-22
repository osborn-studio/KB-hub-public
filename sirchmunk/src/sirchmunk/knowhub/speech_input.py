"""Authenticated microphone transcription using an existing local DSH worker.

Audio stays in memory and goes only to the private loopback recognizer. This
module never downloads models, sends chat messages, or executes transcript text.
"""
from __future__ import annotations

import asyncio
import io
import json
import os
from pathlib import Path
import secrets
import subprocess
import time
import wave

import httpx
from fastapi import Request

from .identity import get_user
from .store import ApiError

MAX_AUDIO_BYTES = 4 * 1024 * 1024
MAX_AUDIO_SECONDS = 120


def validate_audio(audio):
    try:
        with wave.open(io.BytesIO(audio),'rb') as stream:
            if (stream.getnchannels(),stream.getsampwidth(),stream.getframerate(),stream.getcomptype()) != (1,2,16000,'NONE'):
                raise ValueError()
            frames=stream.getnframes()
            if not 0 < frames <= 16000*MAX_AUDIO_SECONDS:
                raise ValueError()
            pcm=stream.readframes(frames)
            if len(pcm)!=frames*2:
                raise ValueError()
    except (wave.Error,EOFError,ValueError):
        raise ApiError('SPEECH_AUDIO_INVALID','录音须为不超过 120 秒的 16kHz 单声道 PCM WAV',422)
    # The existing DSH worker consumes a canonical 44-byte WAV header.
    output=io.BytesIO()
    with wave.open(output,'wb') as target:
        target.setnchannels(1);target.setsampwidth(2);target.setframerate(16000);target.writeframes(pcm)
    return output.getvalue(),frames/16000


class SpeechInput:
    def __init__(self,store):
        self.store=store
        self.lock=asyncio.Lock()
        self.process=None
        self.port=None
        self.token=None

    def config(self):
        path=self.store.root/'speech-input.json'
        try:
            config=json.loads(path.read_text('utf8')) if path.is_file() else {}
        except (ValueError,OSError):
            return {}
        return config if isinstance(config,dict) else {}

    def available(self,config):
        return bool(config.get('enabled') and all(isinstance(config.get(k),str) and Path(config[k]).is_file() for k in
            ('node_binary','worker_path','model_path','tokens_path','vad_path')))

    async def close(self):
        process,self.process=self.process,None
        self.port=self.token=None
        if process and process.returncode is None:
            try:
                process.terminate()
                await asyncio.wait_for(process.wait(),5)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()
            except ProcessLookupError:
                pass

    async def start(self,config):
        if self.process and self.process.returncode is None:
            return
        await self.close()
        self.token=secrets.token_hex(32)
        payload={'dataRoot':str(self.store.root/'speech-input'),'model':config['model_path'],
                 'tokens':config['tokens_path'],'vad':config['vad_path'],'threads':int(config.get('threads',2)),
                 'maxAudioBytes':MAX_AUDIO_BYTES}
        env={**os.environ,'DSH_SPEECH_TOKEN':self.token}
        try:
            self.process=await asyncio.create_subprocess_exec(config['node_binary'],config['worker_path'],json.dumps(payload),
                env=env,stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
            ready=json.loads(await asyncio.wait_for(self.process.stdout.readline(),30))
            port=ready['port']
            if not isinstance(port,int) or not 1 <= port <= 65535:
                raise ValueError()
            self.port=port
        except (OSError,ValueError,KeyError,asyncio.TimeoutError):
            await self.close()
            raise ApiError('SPEECH_START_FAILED','本地 SenseVoice 启动失败，请检查模型和识别运行库',503)

    async def transcribe(self,user,audio):
        actor=self.store.current_user(user)
        if not actor.get('active'):
            raise ApiError('FORBIDDEN','账号已停用',403)
        config=self.config()
        if not self.available(config):
            raise ApiError('SPEECH_NOT_CONFIGURED','本地语音输入尚未配置，请联系管理员',503)
        audio,seconds=validate_audio(audio)
        if self.lock.locked():
            raise ApiError('SPEECH_BUSY','正在识别另一段录音，请稍后重试',429)
        started=time.monotonic()
        async with self.lock:
            try:
                await self.start(config)
                async with httpx.AsyncClient(timeout=120,trust_env=False,follow_redirects=False) as client:
                    response=await asyncio.wait_for(client.post(f'http://127.0.0.1:{self.port}/transcribe?language=auto',
                        headers={'Authorization':'Bearer '+self.token,'Content-Type':'audio/wav'},content=audio),120)
                if response.status_code!=200:
                    raise ApiError('SPEECH_RECOGNITION_FAILED','本地语音识别未完成，请重新录音',502)
                text=response.json()['text']
                if not isinstance(text,str) or not text.strip():
                    raise ApiError('SPEECH_EMPTY','没有识别到语音，请靠近麦克风后重试',422)
                if len(text)>12000:
                    raise ApiError('SPEECH_TOO_LONG','识别文字过长，请缩短录音',422)
                if not self.store.current_user(user).get('active'):
                    raise ApiError('FORBIDDEN','账号已停用，转写结果未发布',403)
                elapsed=round(time.monotonic()-started,3)
                self.store.runtime_log('speech','info','SPEECH_TRANSCRIBED','本地语音转文字完成',
                    details={'duration_ms':round(elapsed*1000)})
                return {'text':text.strip(),'provider':'sensevoice-local','audio_seconds':seconds,'seconds':elapsed}
            except (httpx.HTTPError,asyncio.TimeoutError):
                await self.close()
                raise ApiError('SPEECH_TIMEOUT','本地语音识别超时，请缩短录音后重试',504)
            except (ValueError,KeyError,TypeError):
                await self.close()
                raise ApiError('SPEECH_RESPONSE_INVALID','本地识别返回格式异常，请重试',502)
            except asyncio.CancelledError:
                await self.close()
                raise


def register(app,store):
    service=SpeechInput(store)
    app.state.speech_input=service

    @app.get('/api/kh/speech-input/config')
    async def config(request:Request):
        get_user(request)
        ready=service.available(service.config())
        return {'data':{'available':ready,'provider':'sensevoice-local','max_seconds':MAX_AUDIO_SECONDS,
                        'message':'本地识别，转写后请确认并发送' if ready else '本地语音输入尚未配置'}}

    @app.post('/api/kh/speech-input/transcribe')
    async def transcribe(request:Request):
        user=store.current_user(get_user(request))
        if not user.get('active'):
            raise ApiError('FORBIDDEN','账号已停用',403)
        form=await request.form(max_files=1,max_fields=2)
        file=form.get('audio')
        if not hasattr(file,'read'):
            raise ApiError('SPEECH_AUDIO_REQUIRED','请上传一段录音',422)
        audio=await file.read(MAX_AUDIO_BYTES+1)
        await file.close()
        if len(audio)>MAX_AUDIO_BYTES:
            raise ApiError('SPEECH_AUDIO_TOO_LARGE','录音超过大小限制，请缩短录音',413)
        return {'data':await service.transcribe(user,audio)}
