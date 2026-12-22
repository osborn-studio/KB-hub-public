"""Allow only the original chat UI transport, never the full DSH admin gateway."""
import asyncio
import contextlib
import json
import re
from urllib.parse import unquote

from fastapi import WebSocket, WebSocketDisconnect
from .identity import get_user
from .store import ApiError

UNARY = {
    'session/list','session/page','session/projections','session/modelCatalog',
    'session/cancel','session/prompt','session/updateQueue','session/attachments','workspace/list','workspace/get','skills/list','$events/result',
    'dsBot/call',
}
STREAMS = {'$events','session/follow','session/control','workspace/follow','dsBot/feed'}

# This is narrower than the upstream browser policy: platform knowledge and model
# gateways replace host folders, providers, external connectors and native agents.
NATIVE = {
    'hello','state','notices','avatar','models','efforts','thinking','providers','usage','usage-summary','run-stats',
    'chat','room-chat','send','earlier','exchange','exchange-text','room-progress','group-search',
    'group-rows','group-relay-replies','stop-chat','stop-member-work','stop-room-work','bot-stop-task',
    'answer-question','dismiss-question','view-reply','dismiss-view','approval-answer','btw-delete',
    'secret-cancel','connector-request-cancel','side-new','side-ask','side-cancel','side-close',
    'create-bot','update-bot','duplicate-bot','delete-bot','set-main','create-room','update-room','delete-room',
    'room-todo','goal-draft','goal-control','task-note','task-cancel','abandon-work','resume',
    'section-save','section-order','section-delete','set-flags','set-prefs',
    'memory-view','memory-ask','memory-add','memory-edit','memory-forget','memory-pin','memory-history',
    'memory-restore','memory-tidy-undo','memory-layer','memory-move','learning-answer',
}
FORBIDDEN_FIELDS = {
    'workdir','cwd','path','directory','workspace','workspaceid','provider','providerid','apikey','api_key',
    'baseurl','base_url','endpoint','command','shell','tools','toolpolicy','permission','permissions',
    'capabilities','connectors','mcp','browser','computer','engine','localagent','sessionid',
    'browsergrants','computergrants','allowedtools',
}


def _denied(message='该操作不属于知识库插件授权范围'):
    raise ApiError('TOOL_FORBIDDEN', message, 403)


def _identifier(value):
    return isinstance(value, str) and re.fullmatch(r'[A-Za-z0-9_.:-]{1,256}', value) and '..' not in value


def _text_content(value):
    if not isinstance(value, list) or not value or len(value) > 100: _denied('只接受文字消息')
    total = 0
    for part in value:
        if not isinstance(part, dict) or set(part) != {'type','text'} or part['type'] != 'text' or not isinstance(part['text'], str):
            _denied('只接受文字消息')
        total += len(part['text'])
    if total > 100000 or not any(part['text'].strip() for part in value):
        _denied('消息为空或过长')


def check_session_request(endpoint, body):
    # Generated DSH methods have a named `request` argument, distinct from
    # dsBot/call's two named arguments `endpoint` and `payload`.
    if not isinstance(body, dict) or set(body) != {'args'} or not isinstance(body['args'], dict) or set(body['args']) != {'request'}:
        _denied('会话 RPC 参数格式无效')
    request = body['args']['request']
    if not isinstance(request, dict) or not _identifier(request.get('sessionId')):
        _denied('会话标识无效')
    if endpoint == 'session/prompt':
        if set(request)-{'requestId','sessionId','mode','content','clientTimeZone'} or not _identifier(request.get('requestId')):
            _denied('消息参数未授权')
        if request.get('mode') not in ('queue','steer'): _denied('消息模式未授权')
        if 'clientTimeZone' in request and (not isinstance(request['clientTimeZone'], str) or len(request['clientTimeZone']) > 100):
            _denied('时区格式无效')
        _text_content(request.get('content'))
    elif endpoint == 'session/updateQueue':
        if set(request) != {'sessionId','itemId','action'} or not _identifier(request.get('itemId')):
            _denied('队列参数未授权')
        action = request['action']
        if not isinstance(action, dict): _denied('队列操作无效')
        if action.get('kind') == 'edit':
            if set(action) != {'kind','content'}: _denied('队列操作未授权')
            _text_content(action['content'])
        elif action.get('kind') not in ('remove','steer') or set(action) != {'kind'}:
            _denied('队列操作未授权')
    return request


def check_native_call(body):
    if not isinstance(body, dict) or set(body)-{'endpoint','payload'} or not isinstance(body.get('endpoint'),str) or body['endpoint'] not in NATIVE:
        _denied()
    payload = body.get('payload')
    if payload is None: payload = {}
    if not isinstance(payload, dict): _denied('原生操作参数需为对象')
    # Upstream update/create routines accept host-capability configuration alongside
    # names. Reject those recursively so nested option objects cannot smuggle it in.
    if body['endpoint'] in {'create-bot','update-bot','duplicate-bot','create-room','update-room','set-prefs','set-flags'}:
        def check_options(value):
            if isinstance(value, dict):
                for key, item in value.items():
                    if key.lower() in FORBIDDEN_FIELDS: _denied()
                    if key in ('model','defaultModel','defaultBotModel','appliedModel') and item != 'knowhub/knowhub':
                        _denied('模型须由平台统一提供')
                    check_options(item)
            elif isinstance(value, list):
                for item in value: check_options(item)
        check_options(payload)
    return body


def check_http_path(path, method):
    clean=unquote(path).rstrip('/')
    if clean != path.rstrip('/') or '\\' in clean or any(part in ('.','..') for part in clean.split('/')):
        _denied('插件路径无效')
    if clean in ('api','api/kh-bridge','api/kh-plugin','api/remote.mux','connect'):
        raise ApiError('TOOL_FORBIDDEN','内部运行时通道不能从页面直接调用',403)
    if clean.startswith('api/') and clean!='api/bot' and clean[4:] not in UNARY:
        raise ApiError('TOOL_FORBIDDEN','该系统接口不属于知识库助手范围',403)
    if clean.startswith('api/') and method.upper() != 'POST':
        _denied('原生接口只接受受校验的 POST 请求')
    if not clean.startswith('api/') and method.upper() not in ('GET','HEAD'):
        _denied()


def check_http_body(path, method, body):
    check_http_path(path, method)
    clean = path.rstrip('/')
    if clean == 'api/bot':
        return check_native_call(body)
    if clean.startswith('api/'):
        # Connection unary RPC has an outer correlation envelope, unlike the
        # native /api/bot Fetch route and the Gateway WebSocket stream carrier.
        # dsh-client-connection createWebConnectionRpc emits this exact shape.
        if not isinstance(body, dict) or set(body) != {'type','rpcId','method','payload'}:
            raise ApiError('INVALID_INPUT', 'RPC 请求需包含完整 client-request 包壳', 422)
        if body['type'] != 'client-request' or not _identifier(body.get('rpcId')):
            raise ApiError('INVALID_INPUT', 'RPC 请求方向或关联标识无效', 422)
        if body.get('method') != clean[4:]:
            _denied('RPC 方法与请求路径不匹配')
        body = body['payload']
        if not isinstance(body, dict) or set(body) != {'args'} or not isinstance(body['args'], dict):
            raise ApiError('INVALID_INPUT', 'RPC 需使用命名 args 对象', 422)
    if clean == 'api/dsBot/call':
        return check_native_call(body['args'])
    if clean in ('api/session/prompt','api/session/updateQueue'):
        return check_session_request(clean[4:], body)
    if clean.startswith('api/'):
        if clean[4:] not in UNARY: _denied()
    return body


def check_stream_message(raw, opened):
    try: message=json.loads(raw)
    except (ValueError,TypeError): raise ApiError('TOOL_FORBIDDEN','实时消息格式无效',403)
    if not isinstance(message,dict) or not isinstance(message.get('streamId'),str):
        raise ApiError('TOOL_FORBIDDEN','实时消息格式无效',403)
    sid=message['streamId'];kind=message.get('type')
    if kind=='open':
        if set(message)!={'type','streamId','endpoint','payload'} or not isinstance(message['endpoint'],str) or message['endpoint'] not in STREAMS or sid in opened:
            raise ApiError('TOOL_FORBIDDEN','此实时通道未授权',403)
        payload = message['payload']
        if not isinstance(payload, dict) or set(payload)-{'args'} or not isinstance(payload.get('args',{}),dict):
            _denied('实时通道参数格式无效')
        if message['endpoint'] in ('dsBot/feed','session/control') and payload.get('args'):
            _denied('团队事件通道不接受操作参数')
        opened.add(sid)
    elif kind in ('item','end','cancel'):
        if sid not in opened or set(message)-{'type','streamId','value'}:
            raise ApiError('TOOL_FORBIDDEN','此实时通道未打开',403)
        if kind == 'item':
            _denied('此事件通道不接受客户端操作')
        # end only closes the uplink: follow streams may still send output and
        # accept cancel. Keep known IDs so late packets after cancel are handled
        # by the native mux instead of disconnecting every stream on the socket.
    else: raise ApiError('TOOL_FORBIDDEN','实时消息类型未授权',403)
    return message


def register_socket(app, service):
    @app.websocket('/api/kh/assistant/frame/{scope}/api/remote.mux')
    async def mux(websocket: WebSocket, scope: str):
        try:
            user=get_user(websocket)
            instance=service.runtime.owned(user,websocket.cookies['kh_session'],scope)
            origin=websocket.headers.get('origin')
            expected=('https' if websocket.url.scheme=='wss' else 'http')+'://'+websocket.headers.get('host','')
            if origin!=expected: raise ApiError('ORIGIN_FORBIDDEN','实时连接来源不匹配',403)
        except (ApiError,KeyError):
            await websocket.close(code=4403)
            return
        from websockets.asyncio.client import connect
        cookies='; '.join(f'{key}={value}' for key,value in instance.client.cookies.items())
        upstream_url=instance.base_url.replace('http://','ws://',1)+'/api/remote.mux'
        try:
            async with connect(upstream_url,origin=instance.base_url,
                    additional_headers={'Cookie':cookies},max_size=2*1024*1024,proxy=None) as upstream:
                await websocket.accept()
                opened=set()
                async def browser_to_host():
                    while True:
                        raw=await websocket.receive_text()
                        if len(raw)>2*1024*1024: raise ApiError('TOOL_FORBIDDEN','实时消息过大',403)
                        live=get_user(websocket);service.runtime.owned(live,websocket.cookies['kh_session'],scope)
                        check_stream_message(raw,opened)
                        await upstream.send(raw)
                async def host_to_browser():
                    async for raw in upstream:
                        live=get_user(websocket);service.runtime.owned(live,websocket.cookies['kh_session'],scope)
                        if not isinstance(raw,str): raise ApiError('TOOL_FORBIDDEN','不支持二进制实时消息',403)
                        await websocket.send_text(raw)
                async def revocation_watch():
                    while True:
                        await asyncio.sleep(1)
                        live=get_user(websocket);service.runtime.owned(live,websocket.cookies['kh_session'],scope)
                tasks=[asyncio.create_task(fn()) for fn in (browser_to_host,host_to_browser,revocation_watch)]
                done,pending=await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
                for task in pending: task.cancel()
                await asyncio.gather(*pending,return_exceptions=True)
                errors=[task.exception() for task in done if not task.cancelled()]
                await websocket.close(code=4403 if any(isinstance(e,ApiError) for e in errors) else 1000)
        except (WebSocketDisconnect,RuntimeError,ConnectionError,OSError):
            with contextlib.suppress(RuntimeError): await websocket.close(code=1011)
