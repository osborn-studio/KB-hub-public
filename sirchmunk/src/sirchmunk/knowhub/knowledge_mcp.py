"""Stateless Streamable HTTP MCP over the existing account-scoped knowledge services."""
import hashlib
import json
import os
import secrets
import time
from urllib.parse import urlsplit

from fastapi import Request
from fastapi.responses import JSONResponse, Response
from starlette.concurrency import run_in_threadpool
from .content import json_body
from .identity import get_user
from .answer_access import answer_access
from .store import ApiError, now
from .global_bot_tools import global_tool

VERSIONS = ('2025-11-25', '2025-06-18', '2025-03-26')
STRING = {'type': 'string'}
INTEGER = {'type': 'integer'}

def tool(name, description, properties, required=(), write=False):
    return {'name': 'kh_'+name, 'description': description,
            'inputSchema': {'type': 'object', 'properties': properties, 'required': list(required), 'additionalProperties': False},
            'annotations': {'readOnlyHint': not write, 'destructiveHint': write, 'openWorldHint': False}}

TOOLS = [
    tool('list_libraries', '列出当前账号可访问的知识库及读写权限', {}),
    tool('list_files', '列出资料，省略 library_id 时跨库查找', {'library_id': STRING, 'query': STRING}),
    tool('search', '跨库检索授权原文，返回可追溯的来源、版本与片段', {'query': STRING, 'library_id': STRING}, ['query']),
    tool('read_file', '分页读取原文和可引用块，next_offset 表示下一页', {'source_id': STRING, 'version_id': STRING, 'offset': INTEGER, 'limit': INTEGER}, ['source_id']),
    tool('download_file', '读取文件原件的 Base64 内容，用于客户端编辑后上传新版本', {'source_id':STRING,'version_id':STRING}, ['source_id']),
    tool('upload_file', '上传文件；replaces_id 替换同一资料并保留历史版本。text_content 与 content_base64 二选一',
         {k: STRING for k in ('library_id','filename','text_content','content_base64','folder_id','replaces_id','idempotency_key')}, ['library_id','filename'], True),
    tool('list_notes', '列出指定知识库内的可见笔记', {'library_id': STRING}, ['library_id']),
    tool('read_note', '读取笔记正文和当前 revision', {'note_id': STRING}, ['note_id']),
    tool('save_note', '创建或更新笔记。创建需 library_id、title；更新需 note_id、最新 revision，冲突时不会覆盖',
         {**{k: STRING for k in ('note_id','library_id','title','markdown','folder_id')}, 'revision': INTEGER}, ['markdown'], True),
]

def register(app, store):
    from .legal_import import LegalImport
    app.state.legal_import=LegalImport(app,store)
    @app.post('/api/kh/legal/library')
    async def bind_legal_library(request:Request):
        body=await json_body(request);user=get_user(request);store.require_admin(user)
        library_id=body.get('library_id')
        if not isinstance(library_id,str) or not library_id:raise ApiError('INVALID_INPUT','请选择法律资料库',422)
        store.authorize(user,library_id,'manage')
        store.execute('INSERT OR REPLACE INTO kh_legal_library VALUES(1,?)',(library_id,))
        store.audit(user,'legal.library.bind','library',library_id,'personal')
        return {'data':{'library_id':library_id}}
    register_endpoint(app,store)
    register_endpoint(app,store,legal=True)

def register_endpoint(app,store,legal=False):
    prefix='/api/kh/legal/mcp' if legal else '/api/kh/mcp'
    table='kh_legal_mcp_tokens' if legal else 'kh_mcp_tokens'
    definitions=app.state.legal_import.tools(tool) if legal else TOOLS
    store.execute(f'''CREATE TABLE IF NOT EXISTS {table}(
        user_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, mode TEXT NOT NULL,
        created_at TEXT NOT NULL, expires_at REAL NOT NULL{', library_id TEXT NOT NULL' if legal else ''})''')

    def origin(request):
        value = request.headers.get('origin')
        if value:
            parsed, target = urlsplit(value), urlsplit(str(request.base_url))
            if parsed.scheme != target.scheme or parsed.netloc != target.netloc or parsed.path or parsed.query or parsed.fragment:
                raise ApiError('ORIGIN_FORBIDDEN', '请求来源不匹配', 403)

    def authenticate(request):
        origin(request)
        authorization = request.headers.get('authorization', '')
        scheme, _, token = authorization.partition(' ')
        if scheme.casefold() != 'bearer' or not token:
            raise ApiError('AUTH_REQUIRED', '请配置知识库 MCP 访问令牌', 401)
        row = store.one(f'SELECT * FROM {table} WHERE token_hash=? AND expires_at>?',
                        (hashlib.sha256(token.encode()).hexdigest(), time.time()))
        user = store.one('SELECT id,username,name,role,active,department_id FROM users WHERE id=?', (row['user_id'],)) if row else None
        if not user or not user['active']:
            raise ApiError('AUTH_REQUIRED', 'MCP 令牌已失效，请在设置的 MCP 接入中重新生成', 401)
        if legal and app.state.legal_import.library(user)['id']!=row['library_id']:
            raise ApiError('AUTH_REQUIRED','法律资料库已调整，请重新生成专用令牌',401)
        return user, row

    def configuration(request, user):
        library=app.state.legal_import.library(user,False) if legal else None
        row = store.one(f'SELECT mode,created_at,expires_at{",library_id" if legal else ""} FROM {table} WHERE user_id=? AND expires_at>?', (user['id'],time.time()))
        if legal and row and (not library or row['library_id']!=library['id']):row=None
        return {'url': str(request.base_url).rstrip('/')+prefix, 'transport':'streamable-http',
                'protocol_version': VERSIONS[0], 'tools': definitions, 'access': row,
                'library':{'id':library['id'],'name':library['name']} if library else None,
                'scope':library['name'] if library else '法律资料库尚未绑定' if legal else '当前账号可访问的知识库', 'configured': bool(row)}

    @app.get(prefix+'/access')
    async def access(request: Request):
        return {'data': configuration(request, get_user(request))}

    @app.post(prefix+'/access')
    async def issue(request: Request):
        user=get_user(request); body=await json_body(request)
        origin(request)
        user=store.current_user(user)
        if not user['active']:
            raise ApiError('FORBIDDEN','账号已停用',403)
        mode=body.get('mode','read_write')
        if mode not in ('read_only','read_write'):
            raise ApiError('INVALID_INPUT','请选择只读或读写授权',422)
        token='khmcp_'+secrets.token_urlsafe(36)
        ttl=max(300,min(365*86400,int(os.getenv('KNOWHUB_MCP_TOKEN_TTL','2592000'))))
        library=app.state.legal_import.library(user) if legal else None
        values=(user['id'],hashlib.sha256(token.encode()).hexdigest(),mode,now(),time.time()+ttl)
        if legal:values+= (library['id'],)
        store.execute(f'INSERT OR REPLACE INTO {table} VALUES({",".join("?" for _ in values)})',values)
        store.audit(user,'mcp.issue','mcp','legal' if legal else 'access','personal',{'mode':mode})
        return JSONResponse({'data':{**configuration(request,user),'token':token}},headers={'Cache-Control':'no-store'})

    @app.delete(prefix+'/access')
    async def revoke(request: Request):
        user=get_user(request)
        origin(request)
        store.execute(f'DELETE FROM {table} WHERE user_id=?',(user['id'],))
        store.audit(user,'mcp.revoke','mcp','access','personal')
        return {'data':{'revoked':True}}

    @app.get(prefix)
    async def no_stream(request: Request):
        authenticate(request)
        return Response(status_code=405,headers={'Allow':'POST'})

    @answer_access
    def call(user, access, name, args):
        definition=next((t for t in definitions if t['name']==name),None)
        if definition is None:
            raise ApiError('UNKNOWN_TOOL','未找到知识库工具',422)
        if not isinstance(args,dict):
            raise ApiError('INVALID_INPUT','工具参数需为对象',422)
        schema=definition['inputSchema']
        if any(k not in args for k in schema['required']) or any(k not in schema['properties'] for k in args):
            raise ApiError('INVALID_INPUT','工具参数缺失或包含未知字段',422)
        for key,value in args.items():
            kind=schema['properties'][key]['type']
            if (kind=='string' and not isinstance(value,str)) or (kind=='integer' and type(value) is not int):
                raise ApiError('INVALID_INPUT','工具参数类型不正确',422)
        if access['mode']=='read_only' and not definition['annotations']['readOnlyHint']:
            raise ApiError('FORBIDDEN','此 MCP 令牌仅允许读取',403)
        if legal:return app.state.legal_import.call(user,name,args)
        name=name.removeprefix('kh_')
        notes=app.state.notes_tasks
        if name=='list_notes':
            return notes.list_notes(user,args['library_id'])
        if name=='read_note':
            return notes.get_note(user,args['note_id'])
        if name=='save_note':
            if args.get('note_id'):
                return notes.update_note(user,args['note_id'],args)
            return notes.create_note(user,args)
        return global_tool(app.state.assistant,user,{'library_id':'*'},name,args)

    @app.post(prefix)
    async def endpoint(request: Request):
        user,access=authenticate(request)
        version=request.headers.get('mcp-protocol-version')
        if version and version not in VERSIONS:
            return JSONResponse({'jsonrpc':'2.0','id':None,'error':{'code':-32600,'message':'Unsupported MCP protocol version'}},status_code=400)
        try:
            payload=bytearray()
            async for chunk in request.stream():
                payload.extend(chunk)
                if len(payload)>32*1024*1024:
                    raise ApiError('REQUEST_TOO_LARGE','MCP 请求超过 32 MiB 限制',413)
            body=json.loads(payload)
        except (ValueError,UnicodeError):
            return JSONResponse({'jsonrpc':'2.0','id':None,'error':{'code':-32700,'message':'Parse error'}},status_code=400)
        if not isinstance(body,dict) or body.get('jsonrpc')!='2.0' or not isinstance(body.get('method'),str):
            return JSONResponse({'jsonrpc':'2.0','id':None,'error':{'code':-32600,'message':'Invalid request'}},status_code=400)
        if 'id' not in body:
            return Response(status_code=202)
        reply={'jsonrpc':'2.0','id':body['id']};method=body['method'];params=body.get('params',{})
        if not isinstance(params,dict):
            return {**reply,'error':{'code':-32602,'message':'Invalid params'}}
        if method=='initialize':
            requested=params.get('protocolVersion')
            result={'protocolVersion':requested if requested in VERSIONS else VERSIONS[0],
                    'capabilities':{'tools':{'listChanged':False}},'serverInfo':{'name':'knowhub-legal' if legal else 'knowhub','version':'1.0.0'},
                    'instructions':'先列库再检索和读取。所有操作遵守当前账号权限，写入须符合用户任务；替换文件保留版本。'}
        elif method=='ping': result={}
        elif method=='tools/list': result={'tools':definitions}
        elif method=='tools/call':
            name=params.get('name')
            if not isinstance(name,str) or not any(t['name']==name for t in definitions):
                return {**reply,'error':{'code':-32602,'message':'Unknown tool'}}
            try:
                value=await run_in_threadpool(call,user,access,name,params.get('arguments',{}))
                result={'content':[{'type':'text','text':json.dumps(value,ensure_ascii=False)}],
                        'structuredContent':{'result':value},'isError':False}
            except ApiError as exc:
                result={'content':[{'type':'text','text':json.dumps({'code':exc.code,'message':exc.message},ensure_ascii=False)}],'isError':True}
            store.audit(user,'mcp.tool','mcp',name,'personal',{'success':not result['isError']})
        else: return {**reply,'error':{'code':-32601,'message':'Method not found'}}
        return JSONResponse({**reply,'result':result},headers={'Cache-Control':'no-store'})
