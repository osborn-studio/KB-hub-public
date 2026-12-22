"""Standalone authenticated Knowhub service and same-origin static UI."""
from __future__ import annotations
import asyncio
from contextlib import asynccontextmanager, suppress
import logging
import os
import re
import httpx
from pathlib import Path
from urllib.parse import urlsplit
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from .store import Store, ApiError
from . import identity, content

logger = logging.getLogger(__name__)


def create_app(root=None, static_dir=None, worker=True):
    data_root=Path(root or os.getenv('KNOWHUB_DATA_DIR',str(Path.home()/'.knowhub')))
    store=Store(data_root, api_owner=True)
    try:
        return _create_owned_app(store, static_dir, worker)
    except BaseException:
        store.close()
        raise


def _create_owned_app(store, static_dir, worker):
    from .frame_policy import frame_headers
    ui_frame_headers=frame_headers(os.getenv('KNOWHUB_FRAME_ANCESTORS',''))
    # One product process owns the runtime. A previous process cannot still finish
    # these calls; keep their unknown usage visible instead of leaving them running.
    from .store import now
    store.execute("UPDATE usage SET status='interrupted',completed_at=? WHERE status='running'", (now(),))
    identity.bootstrap(store)

    @asynccontextmanager
    async def lifespan(app):
        from .hotspot import HOT_TIMEOUT_SECONDS
        app.state.hotspot_http = httpx.AsyncClient(timeout=HOT_TIMEOUT_SECONDS, follow_redirects=False)
        async def process(lane):
            while True:
                try:
                    worked=await app.state.content.process_one(lane)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    logger.exception('Background processing iteration failed')
                    worked=False
                await asyncio.sleep(0.05 if worked else 0.5)
        lanes=('source',) if app.state.content.raw else ('source','wiki')
        tasks=[asyncio.create_task(process(lane)) for lane in lanes] if worker else []
        if worker and app.state.content.raw:
            from evolution.bridge.api import work
            tasks.append(asyncio.create_task(work(app)))
        if worker and os.getenv('KH_LOCAL_REHEARSAL')!='1':
            app.state.feishu_sync.start()
        await app.state.chat.files.resume()
        try:
            yield
        finally:
            await asyncio.to_thread(app.state.feishu_sync.close)
            for task in tasks:
                task.cancel()
            for task in tasks:
                try:
                    await task
                except asyncio.CancelledError:
                    pass
            chat_service=getattr(app.state,'chat',None)
            if chat_service:
                await chat_service.close()
            assistant_service=getattr(app.state,'assistant',None)
            if assistant_service:
                await assistant_service.runtime.close()
                await assistant_service.upstream.close()
            await app.state.hotspot_http.aclose()
            await app.state.speech_input.close()
            language_service=getattr(app.state,'language',None)
            if language_service:
                language_service.storage.close()
            store.close()

    app=FastAPI(title='Knowhub',version='1.0.0',docs_url=None,redoc_url=None,lifespan=lifespan)
    app.state.store=store

    @app.exception_handler(ApiError)
    async def api_error(request,exc):
        if exc.status>=500:
            store.runtime_log('api','error',exc.code,exc.message,details={'method':request.method,'path':request.url.path,'http_status':exc.status})
        return JSONResponse({'error':{'code':exc.code,'message':exc.message}},status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request,exc):
        return JSONResponse({'error':{'code':'INVALID_INPUT','message':'请求参数不正确，请检查输入'}},status_code=422)

    @app.middleware('http')
    async def boundary(request: Request,call_next):
        if request.url.path.startswith('/api/') and not request.url.path.startswith('/api/kh/'):
            return JSONResponse({'error':{'code':'NOT_FOUND','message':'接口不存在'}},status_code=404)
        if request.method not in ('GET','HEAD','OPTIONS'):
            origin=request.headers.get('origin')
            if origin:
                try:
                    parsed=urlsplit(origin)
                    target=urlsplit(str(request.base_url))
                    valid=(parsed.scheme in ('http','https') and parsed.scheme==target.scheme and
                           parsed.hostname==target.hostname and
                           (parsed.port or (443 if parsed.scheme=='https' else 80))==(target.port or (443 if target.scheme=='https' else 80)) and
                           not parsed.username and not parsed.password and not parsed.path and not parsed.query and not parsed.fragment)
                except ValueError:
                    valid=False
                if not valid:
                    return JSONResponse({'error':{'code':'ORIGIN_FORBIDDEN','message':'请求来源不匹配，请从本站重试'}},status_code=403)
        try:
            response=await call_next(request)
        except Exception:
            logger.exception('Product request failed')
            with suppress(Exception):  # A database/ownership fault also disables DB logging.
                store.runtime_log('api','error','INTERNAL_ERROR','请求处理出现异常，请检查服务端诊断',details={'method':request.method,'path':request.url.path})
            response=JSONResponse({'error':{'code':'INTERNAL_ERROR','message':'操作未完成，请稍后重试'}},status_code=500)
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers.setdefault('Referrer-Policy','same-origin')
        if request.url.path.startswith('/api/kh/assistant/frame/'):
            response.headers['X-Frame-Options']='SAMEORIGIN'
            response.headers['Content-Security-Policy']="frame-ancestors 'self'"
        elif request.url.path == '/bot-workbench':
            response.headers['X-Frame-Options']='DENY'
        elif (request.url.path.startswith('/api/kh/sources/') and request.url.path.endswith('/original')
              and response.status_code in (200, 206)
              and response.headers.get('content-type') == 'application/pdf'
              and response.headers.get('content-disposition', '').split(';', 1)[0] == 'inline'):
            # Only an authorized inline PDF (including range reads) may appear in our viewer.
            response.headers['X-Frame-Options'] = 'SAMEORIGIN'
            response.headers['Content-Security-Policy'] = "frame-ancestors 'self'"
        else:
            response.headers.update(frame_headers('') if request.url.path.startswith('/api/') else ui_frame_headers)
        if request.url.path.startswith('/api/'):
            # Only the authenticated plugin gateway may mark revisioned public
            # client code cacheable. Business API responses stay uncached.
            plugin_asset=(request.url.path.startswith('/api/kh/assistant/frame/') and
                request.method in ('GET','HEAD') and response.status_code==200 and
                response.headers.get('Cache-Control')=='private, max-age=86400, immutable')
            if not plugin_asset: response.headers['Cache-Control']='no-store'
        return response

    identity.register(app,store)
    from . import dsh_desktop
    dsh_desktop.register(app,store)
    content.register(app,store)
    from . import notes_tasks
    notes_tasks.register(app,store)
    from . import login_stats
    login_stats.register(app,store)
    from . import calendar
    calendar.register(app,store)
    from . import data_browser
    data_browser.register(app,store)
    from . import feishu_connection
    feishu_connection.register(app,store)
    from .bot_tools import register as register_bot_tools
    register_bot_tools(app,app.state.content)
    from .source_moves import register as register_moves
    register_moves(app,app.state.content)
    from . import hotspot
    hotspot.register(app,store)
    from . import chat
    chat.register(app,store)
    from . import assistant
    assistant.register(app,store)
    from . import knowledge_mcp
    knowledge_mcp.register(app,store)
    from .language import api as language_api
    language_api.register(app,store)
    from . import speech_input
    speech_input.register(app,store)
    from . import runtime
    runtime.register(app,store)
    from . import ontology
    ontology.register(app,store)
    if app.state.content.raw:
        from evolution.bridge.api import register
        register(app)
    store.runtime_log('system','info','SERVICE_STARTED','Knowhub 服务已启动')

    @app.get('/health')
    async def health():
        store.one('SELECT 1')
        return {'status':'healthy','product':'Knowhub','database':'connected','worker_enabled':worker}

    ui=Path(static_dir or os.getenv('KNOWHUB_WEB_DIR',str(Path(__file__).resolve().parents[3]/'web'/'out'))).resolve()

    @app.api_route('/{path:path}',methods=['GET','HEAD'])
    async def static(path: str, request: Request):
        if app.state.content.raw and path.strip('/') in ('wiki','wiki.html'):
            from fastapi.responses import RedirectResponse
            alias=request.query_params.get('page') or request.query_params.get('page_id')
            if alias:
                from evolution.bridge.api import historical
                return RedirectResponse(historical(app,request,alias))
            return RedirectResponse('/knowledge')
        if app.state.content.raw and path.strip('/') in ('evolution', 'evolution/index.html'):
            from fastapi.responses import RedirectResponse
            return RedirectResponse('/summary' if request.query_params.get('view') == 'summary' else '/knowledge')
        if path.startswith('api/'):
            raise ApiError('NOT_FOUND','接口不存在',404)
        candidate=(ui/(path or 'index.html')).resolve()
        if not candidate.is_relative_to(ui):
            raise ApiError('NOT_FOUND','页面不存在',404)
        for file in (candidate,candidate.with_suffix('.html'),candidate/'index.html'):
            if file.is_file():
                response=FileResponse(file)
                if file.suffix=='.html':
                    response.headers['Cache-Control']='no-cache'
                return response
        # Next 16 on Windows can export nested segment files while the browser
        # requests their flattened names. Resolve only that generated namespace.
        if re.fullmatch(r'__next\.[A-Za-z0-9_@!$-]+(?:\.[A-Za-z0-9_@!$-]+)+\.txt',candidate.name):
            parts=candidate.stem.split('.')
            segment=candidate.parent.joinpath('.'.join(parts[:2]),*parts[2:]).with_suffix('.txt').resolve()
            if segment.is_relative_to(ui) and segment.is_file():
                return FileResponse(segment,media_type='text/plain')
        return JSONResponse({'error':{'code':'UI_NOT_BUILT','message':'页面尚未构建，请先运行前端构建'}},status_code=404)
    return app


def app_factory():
    return create_app()
