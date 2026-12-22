"""Account-wide knowledge tools; writes use the same APIs and ACLs as the UI."""
import base64
import hashlib
import os
from urllib.parse import unquote, urlsplit

import httpx

from .answer_access import answer_access
from .store import ApiError


def api_path(value):
    if not isinstance(value, str):
        raise ApiError('INVALID_INPUT', '请提供知识库 API 路径', 422)
    parsed = urlsplit(value)
    path = unquote(parsed.path)
    if (parsed.scheme or parsed.netloc or parsed.query or parsed.fragment or
            not path.startswith('/') or '\\' in path or '%' in path or
            any(part in ('.', '..') for part in path.split('/'))):
        raise ApiError('INVALID_INPUT', '仅支持本站知识库 API 路径', 422)
    if not path.startswith('/api/kh/'):
        path = '/api/kh' + path
    relative = path[len('/api/kh/'):]
    # Credentials and the runtime control channel are not knowledge operations.
    if relative.split('/')[0] in ('assistant','ds-bot','plugins','login','logout','dsh-desktop'):
        raise ApiError('INVALID_INPUT', '此路径不是知识库业务操作', 422)
    return path


@answer_access
async def api_request(service, user, scope, args):
    if not isinstance(args, dict):
        raise ApiError('INVALID_INPUT', '工具参数需为对象', 422)
    path = api_path(args.get('path'))
    method = str(args.get('method', 'GET')).upper()
    if method not in ('GET','POST','PUT','PATCH','DELETE'):
        raise ApiError('INVALID_INPUT', '请求方法无效', 422)
    instance = next((v for v in service.upstream.instances.values()
        if v['user']['id'] == user['id'] and
        hashlib.sha256(v['session'].encode()).hexdigest() == scope['session_hash']), None)
    if not instance:
        raise ApiError('AUTH_REQUIRED', '请重新连接 Bot', 401)
    # Use the authenticated login through the real app, never elevate the actor
    # or add a new externally forgeable authentication header.
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=service.app),
            base_url='http://knowhub.internal', cookies={'kh_session':instance['session']},
            follow_redirects=False, timeout=60) as client:
        response = await client.request(method, path, params=args.get('query'), json=args.get('body'))
    if 'application/json' not in response.headers.get('content-type',''):
        raise ApiError('INVALID_INPUT', '该接口不返回 JSON；读取文件请使用 read_file', 422)
    service.store.audit(user, 'bot.api', 'api', path, 'personal', {'method':method,'status':response.status_code})
    return {'status':response.status_code,'body':response.json()}


@answer_access
def global_tool(service, user, scope, name, args):
    content = service.app.state.content
    if name == 'list_libraries':
        result = []
        for row in service.store.all('SELECT * FROM libraries WHERE id NOT IN (SELECT library_id FROM library_tombstones) ORDER BY updated_at DESC'):
            permissions = service.store.permissions(user, row['id'])
            if permissions['read']:
                result.append({**row,'permissions':permissions})
        return result
    if name == 'api_schema':
        schema = service.app.openapi()
        query = str(args.get('query','')).casefold()
        paths = {}
        for path, definition in schema['paths'].items():
            try:
                if api_path(path) != path:
                    continue
            except ApiError:
                continue
            if query in path.casefold():
                paths[path] = definition
        return {'paths':paths,'components':schema.get('components',{})}
    library = args.get('library_id')
    if library is not None and (not isinstance(library,str) or not library or library == '*'):
        raise ApiError('INVALID_INPUT','library_id 需为实际知识库 ID；跨库检索请省略此参数',422)
    if library:
        service.authorize(user, library)
    libraries = [library] if library else None
    if name == 'list_files':
        query = str(args.get('query','')).casefold()
        rows = content.visible_source_rows(user, library_ids=libraries)
        return {'files':[{'source_id':s['id'],'version_id':s['current_version'],
            'library_id':s['library_id'],'name':s['name']} for s in rows
            if s['current_version'] and (not query or query in s['name'].casefold())][:200]}
    if name == 'search':
        query = args.get('query','')
        if not isinstance(query,str) or not 1 <= len(query.strip()) <= 500:
            raise ApiError('INVALID_INPUT','请输入1–500字检索词',422)
        if content.raw:
            return service.app.state.chat.search_adapter.tool(user,libraries,query)
        hits = []
        for block in content.source_blocks(user, library_ids=libraries):
            index = block['text'].casefold().find(query.strip().casefold())
            if index < 0:
                continue
            source = content.source(user, block['source_id'])
            hits.append({'source_id':source['id'],'library_id':source['library_id'],
                'version_id':block['version_id'],'block_id':block['id'],'name':source['name'],
                'excerpt':block['text'][max(0,index-100):index+500],'locator':block['locator']})
            if len(hits) >= 30:
                break
        return {'query':query,'matches':hits}
    if name == 'read_file':
        return service.app.state.bot_files.read(user,args.get('source_id'),args.get('version_id'),args.get('offset',0),args.get('limit',16000))
    if name == 'download_file':
        source = content.source(user,args.get('source_id'))
        version = service.store.one('SELECT * FROM kh_versions WHERE source_id=? AND id=?',
            (source['id'],args.get('version_id') or source['current_version']))
        if not version:
            raise ApiError('UNAVAILABLE')
        maximum = int(os.getenv('KNOWHUB_BOT_MAX_BYTES',str(8*1024*1024)))
        if version['size'] > maximum:
            raise ApiError('FILE_TOO_LARGE','文件超过 Bot 原件传输预算，请从知识库页面下载',413)
        data=(service.store.root/version['blob']).read_bytes()
        content.source(user,source['id'])
        content._audit(user,'bot.download',source,{'version_id':version['id']})
        return {'source_id':source['id'],'version_id':version['id'],'filename':version['filename'],
            'sha256':version['hash'],'content_base64':base64.b64encode(data).decode()}
    if name == 'upload_file':
        if not library or not isinstance(args.get('filename'),str):
            raise ApiError('INVALID_INPUT','请指定目标知识库及文件名',422)
        if ('text_content' in args) == ('content_base64' in args):
            raise ApiError('INVALID_INPUT','请提供文本或 Base64 文件，二选一',422)
        try:
            data = args['text_content'].encode('utf8') if 'text_content' in args else base64.b64decode(args['content_base64'],validate=True)
        except (ValueError,TypeError,AttributeError):
            raise ApiError('INVALID_INPUT','文件内容无效',422)
        return content.upload(user,library,args['filename'],data,folder_id=args.get('folder_id'),
            replaces_id=args.get('replaces_id'),key=args.get('idempotency_key'))
    # Keep old task/draft tools compatible, with an explicit destination instead
    # of silently selecting whichever library the UI last visited.
    if name in ('submit_result','report_run') and not library:
        run = service.store.one('SELECT library_id FROM kh_bot_runs WHERE id=? AND user_id=?', (args.get('run_id'),user['id']))
        library = run['library_id'] if run else None
    if not library:
        raise ApiError('INVALID_INPUT','此操作需要指定目标 library_id；先调用 list_libraries',422)
    service.authorize(user, library)
    return service.tool(user,{**scope,'library_id':library},name,args)
