"""Host the pinned DS Bot source and its native client inside KnowHub.

The original host owns tools, teams, memory and permissions. This adapter only
owns process lifetime, platform authentication and same-origin transport.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import socket
import subprocess
import time
from urllib.parse import unquote, urlsplit

import httpx
from fastapi import Request, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, StreamingResponse

from .content import json_body
from .identity import get_user
from .store import ApiError
from .plugins.registry import DSBOT_VERSION, require_enabled, installed, provision_path


class SourceRuntime:
    def __init__(self, service):
        self.service = service
        self.instances = {}
        self.starting = {}
        self.failures = {}
        self.lock = asyncio.Lock()

    @staticmethod
    def scope(user, library, session):
        return hashlib.sha256((user['id']+'\0knowhub-global-bot').encode()).hexdigest()[:32]

    def authorize(self, user, library, session):
        require_enabled(self.service.store)
        self.service.authorize(user, '*')
        row = self.service.store.one('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?',
            (hashlib.sha256(session.encode()).hexdigest(), user['id'], time.time()))
        if not row:
            raise ApiError('AUTH_REQUIRED', '登录已失效，请重新登录', 401)

    def owned(self, user, session, scope):
        value = self.instances.get(scope)
        if not value or value['user']['id'] != user['id']:
            raise ApiError('UNAVAILABLE', 'Bot 工作区不可用', 404)
        self.authorize(user, value['library'], session)
        if value['process'].poll() is not None:
            raise ApiError('BOT_DISCONNECTED', 'Bot 连接已断开，请重新连接', 503)
        return value

    def status(self, user, library, session):
        self.authorize(user, library, session)
        scope = self.scope(user, library, session)
        value = self.instances.get(scope)
        ready = bool(value and value['process'].poll() is None)
        state = 'ready' if ready else 'starting' if scope in self.starting else 'failed' if scope in self.failures or value else 'idle'
        return {'state': state, 'scope_id': scope,
            'frame_url': f'/api/kh/assistant/frame/{scope}/' if ready else None,
            'version': DSBOT_VERSION, 'engine': 'ds-bot-source',
            'message': self.failures.get(scope) or ('Bot 进程已退出，请重新连接' if value and not ready else None)}

    async def prepare(self, user, library, session, base_url, take_over=False):
        library = '*'
        self.authorize(user, library, session)
        if not installed():
            raise ApiError('BOT_NOT_INSTALLED', 'DS Bot 运行依赖未安装或版本不匹配，请按插件说明完成安装', 409)
        scope = self.scope(user, library, session)
        async with self.lock:
            if scope in self.instances and self.instances[scope]['process'].poll() is None:
                value = self.instances[scope]
                # Rebind only the execution lease; keep the team and live process.
                if value.get('token'):
                    session_hash = hashlib.sha256(session.encode()).hexdigest()
                    row = self.service.store.one('SELECT expires_at FROM sessions WHERE token_hash=?', (session_hash,))
                    self.service.store.execute('UPDATE kh_assistant_tokens SET session_hash=?,expires=? WHERE hash=?',
                        (session_hash, row['expires_at'], hashlib.sha256(value['token'].encode()).hexdigest()))
                value['session'] = session
                return self.status(user, library, session)
            if scope not in self.starting:
                # A stable upstream team directory must have only one writer.
                for key, value in list(self.instances.items()):
                    if value['user']['id'] == user['id'] and value['library'] == library:
                        if value['process'].poll() is None and key != scope and not take_over:
                            raise ApiError('BOT_IN_USE', '该团队已在另一个登录会话中打开，请先关闭该会话', 409)
                        await self.stop(value)
                        self.instances.pop(key, None)
                for key, value in list(self.starting.items()):
                    if value['owner'] == (user['id'], library):
                        if not take_over:
                            raise ApiError('BOT_IN_USE', '该团队正在另一个登录会话中启动', 409)
                        value['task'].cancel()
                        await asyncio.gather(value['task'], return_exceptions=True)
                        self.starting.pop(key, None)
                if take_over:
                    self.service.store.audit(user, 'bot.connection.takeover', 'library', library, 'personal')
                self.failures.pop(scope, None)
                task = asyncio.create_task(self.start(user, library, session, scope, base_url))
                self.starting[scope] = {'task': task, 'owner': (user['id'], library)}
                def finished(done):
                    self.starting.pop(scope, None)
                    if not done.cancelled() and done.exception():
                        self.failures[scope] = 'Bot 启动失败，请重新连接并检查运行日志'
                task.add_done_callback(finished)
        return self.status(user, library, session)

    async def start(self, user, library, session, scope, base_url):
        spec = importlib.util.spec_from_file_location('dsbot_provision', provision_path())
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        token = self.service.issue_token(user, library, session)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        value = None
        try:
            config = await asyncio.to_thread(module.provision, data_root=self.service.store.root,
                scope_id=scope, actor_id=user['id'], library_id=library,
                api_url=base_url, tool_token=token, port=port)
            log = open(config['log_path'], 'a', encoding='utf8')
            try:
                process = subprocess.Popen(config['command'], cwd=config['cwd'],
                    env={**os.environ, **config['env']}, stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE, stderr=log, text=True, encoding='utf8',
                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            finally:
                log.close()
            client = httpx.AsyncClient(base_url=f'http://127.0.0.1:{port}', trust_env=False,
                timeout=httpx.Timeout(None, connect=5))
            value = {'process': process, 'client': client, 'base': f'http://127.0.0.1:{port}',
                'user': user, 'library': library, 'session': session, 'token': token}
            async def readiness():
                while True:
                    line = await asyncio.to_thread(process.stdout.readline)
                    if not line:
                        raise RuntimeError('DS Bot exited before ready')
                    try:
                        packet = json.loads(line)
                    except ValueError:
                        continue
                    if packet.get('type') == 'fatal':
                        raise RuntimeError('DS Bot failed to start')
                    if packet.get('type') == 'ready':
                        return packet
            packet = await asyncio.wait_for(readiness(), timeout=90)
            url = urlsplit(packet['url'])
            if url.hostname != '127.0.0.1' or url.port != port:
                raise RuntimeError('Unexpected runtime address')
            auth = await client.get(packet['url'], timeout=10)
            if auth.status_code not in (200, 302, 303, 307, 308) or not client.cookies:
                raise RuntimeError('DS Bot authentication failed')
            self.authorize(user, library, session)
            self.instances[scope] = value
            async def watch_owner():
                try:
                    while process.poll() is None:
                        await asyncio.sleep(2)
                        # An expired browser login revokes tool access, but need not
                        # destroy a persistent team. A new login renews its lease.
                        require_enabled(self.service.store)
                        self.service.authorize(user, '*')
                except ApiError:
                    pass
                finally:
                    await self.stop(value)
                    self.instances.pop(scope, None)
            value['watcher'] = asyncio.create_task(watch_owner())
        except BaseException:
            if value:
                await self.stop(value)
            else:
                self.service.store.execute('DELETE FROM kh_assistant_tokens WHERE hash=?',
                    (hashlib.sha256(token.encode()).hexdigest(),))
            raise

    async def stop(self, value):
        if value.get('stopping'):
            return
        value['stopping'] = True
        watcher = value.get('watcher')
        if watcher and watcher is not asyncio.current_task():
            watcher.cancel()
            await asyncio.gather(watcher, return_exceptions=True)
        process = value['process']
        if process.poll() is None:
            with contextlib.suppress(OSError, ValueError):
                process.stdin.write('{"type":"shutdown"}\n')
                process.stdin.flush()
                process.stdin.close()
            try:
                await asyncio.to_thread(process.wait, timeout=8)
            except subprocess.TimeoutExpired:
                process.kill()
                await asyncio.to_thread(process.wait, timeout=5)
        await value['client'].aclose()
        self.service.store.execute('DELETE FROM kh_assistant_tokens WHERE hash=?',
            (hashlib.sha256(value['token'].encode()).hexdigest(),))

    async def close(self):
        tasks = [v['task'] for v in self.starting.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for value in list(self.instances.values()):
            await self.stop(value)
        self.instances.clear()


def valid_path(path):
    decoded = unquote(path)
    if decoded.startswith('/') or '\\' in decoded or any(x in ('.', '..') for x in decoded.split('/')):
        raise ApiError('UNAVAILABLE', '无效路径', 404)


def register(app, service):
    runtime = SourceRuntime(service)
    service.upstream = runtime

    @app.post('/api/kh/ds-bot/prepare')
    async def prepare(request: Request):
        user = get_user(request)
        body = await json_body(request)
        library = '*'
        take_over = body.get('take_over', False)
        if not isinstance(take_over, bool):
            raise ApiError('INVALID_INPUT', '请确认是否切换登录会话', 422)
        # Use the server's configured address when behind a reverse proxy.
        base = os.getenv('KNOWHUB_ASSISTANT_API_URL') or f"http://127.0.0.1:{request.scope['server'][1]}"
        return {'data': await runtime.prepare(user, library, request.cookies['kh_session'], base, take_over)}

    @app.get('/api/kh/ds-bot/status')
    async def status(request: Request, library_id: str | None = None):
        return {'data': runtime.status(get_user(request), '*', request.cookies['kh_session'])}

    @app.api_route('/api/kh/assistant/frame/{scope}/{path:path}', methods=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'])
    async def frame(scope: str, path: str, request: Request):
        value = runtime.owned(get_user(request), request.cookies['kh_session'], scope)
        valid_path(path)
        target = '/'+path+('?' + request.url.query if request.url.query else '')
        headers = {'accept-encoding': 'identity', 'host': urlsplit(value['base']).netloc}
        for name in ('content-type','accept','last-event-id','range'):
            if name in request.headers:
                headers[name] = request.headers[name]
        if 'origin' in request.headers:
            headers['origin'] = value['base']
        # No method or capability allowlist: upstream validates its own protocol.
        try:
            upstream = await value['client'].send(value['client'].build_request(
                request.method, target, headers=headers, content=await request.body()), stream=True)
        except httpx.HTTPError as exc:
            raise ApiError('BOT_DISCONNECTED', 'Bot 连接中断，请重新连接', 503) from exc
        response_headers = {k:v for k,v in upstream.headers.items() if k.lower() not in
            {'connection','transfer-encoding','content-length','content-encoding','set-cookie','x-frame-options','content-security-policy'}}
        response_headers['cache-control'] = 'no-store'
        location = response_headers.get('location', '')
        if location.startswith(value['base']):
            location = location[len(value['base']):]
        if location.startswith('/'):
            response_headers['location'] = f'/api/kh/assistant/frame/{scope}'+location
        if 'text/html' in upstream.headers.get('content-type', ''):
            try:
                html = (await upstream.aread()).decode('utf8')
            finally:
                await upstream.aclose()
            storage = (provision_path().resolve().parent/'client'/'storage-bootstrap.js').read_text(encoding='utf8')
            stable = hashlib.sha256((value['user']['id']+'\0'+value['library']).encode()).hexdigest()
            injection = '<script>window.__KNOWHUB_PLUGIN_SCOPE__='+json.dumps(stable)+';'+storage+'</script>'
            html = html.replace('<head>', '<head>'+injection, 1)
            return Response(html, status_code=upstream.status_code, headers=response_headers)
        async def chunks():
            try:
                async for chunk in upstream.aiter_bytes():
                    runtime.owned(get_user(request), request.cookies['kh_session'], scope)
                    yield chunk
            except httpx.HTTPError:
                # Logout/plugin disable intentionally terminates native event streams.
                # A live worker's transport failure must still be reported.
                if not value.get('stopping'):
                    raise
            except ApiError:
                # Headers may already be sent; end the stream on revoked access.
                return
            finally:
                await upstream.aclose()
        return StreamingResponse(chunks(), status_code=upstream.status_code, headers=response_headers)

    @app.websocket('/api/kh/assistant/frame/{scope}/{path:path}')
    async def socket_proxy(websocket: WebSocket, scope: str, path: str):
        try:
            value = runtime.owned(get_user(websocket), websocket.cookies['kh_session'], scope)
            valid_path(path)
            expected = ('https' if websocket.url.scheme == 'wss' else 'http')+'://'+websocket.headers.get('host','')
            if websocket.headers.get('origin') != expected:
                raise ApiError('ORIGIN_FORBIDDEN', '连接来源无效', 403)
        except (ApiError, KeyError):
            await websocket.close(code=4403)
            return
        from websockets.asyncio.client import connect
        cookies = '; '.join(f'{k}={v}' for k,v in value['client'].cookies.items())
        target = value['base'].replace('http://','ws://',1)+'/'+path
        if websocket.url.query:
            target += '?'+websocket.url.query
        tasks = []
        try:
            async with connect(target, origin=value['base'], additional_headers={'Cookie':cookies},
                    max_size=None, proxy=None) as upstream:
                await websocket.accept()
                async def to_host():
                    while True:
                        packet = await websocket.receive()
                        if packet['type'] == 'websocket.disconnect':
                            return
                        runtime.owned(get_user(websocket), websocket.cookies['kh_session'], scope)
                        await upstream.send(packet.get('text') if packet.get('text') is not None else packet['bytes'])
                async def to_browser():
                    async for packet in upstream:
                        runtime.owned(get_user(websocket), websocket.cookies['kh_session'], scope)
                        if isinstance(packet, str):
                            await websocket.send_text(packet)
                        else:
                            await websocket.send_bytes(packet)
                async def lease():
                    while True:
                        await asyncio.sleep(1)
                        runtime.owned(get_user(websocket), websocket.cookies['kh_session'], scope)
                tasks = [asyncio.create_task(fn()) for fn in (to_host,to_browser,lease)]
                await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        except (WebSocketDisconnect, RuntimeError, ConnectionError, OSError, ApiError):
            pass
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            with contextlib.suppress(RuntimeError, WebSocketDisconnect):
                await websocket.close()
