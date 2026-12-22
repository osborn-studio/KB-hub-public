"""Same-origin authenticated language API; audio never enters a public directory."""
import json

from fastapi import Request
from fastapi.responses import Response, JSONResponse

from ..identity import get_user
from ..store import ApiError
from .resolver import ContentResolver
from .service import LanguageService


async def body(request):
    raw=bytearray()
    async for part in request.stream():
        if len(raw)+len(part)>16384:
            raise ApiError('INVALID_INPUT','请求内容过长',413)
        raw.extend(part)
    try:
        value=json.loads(raw)
    except (ValueError,UnicodeError):
        raise ApiError('INVALID_INPUT','请求内容格式无效',422)
    if not isinstance(value,dict):
        raise ApiError('INVALID_INPUT','请求内容格式无效',422)
    return value


def register(app,store):
    service=LanguageService(store,ContentResolver(store,app.state.content))
    app.state.language=service
    def task_response(data):
        return JSONResponse({'data':data},status_code=202 if data['status'] in ('queued','running') else 200)

    @app.post('/api/kh/language/resolve')
    async def resolve(request: Request):
        user=get_user(request)
        value=await body(request)
        return {'data':await service.resolve(user,value.get('ref'))}

    @app.post('/api/kh/language/translations')
    async def translation(request: Request):
        user=get_user(request)
        return task_response(await service.create(user,'translation',await body(request)))

    @app.post('/api/kh/language/speech')
    async def speech(request: Request):
        user=get_user(request)
        return task_response(await service.create(user,'speech',await body(request)))

    @app.get('/api/kh/language/tasks/{task_id}')
    async def task(task_id: str,request: Request):
        return {'data':await service.task(get_user(request),task_id)}

    @app.get('/api/kh/language/audio/{artifact_id}/{index}')
    async def audio(artifact_id: str,index: int,request: Request):
        data,mime=await service.audio(get_user(request),artifact_id,index)
        return Response(data,media_type=mime,headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':'inline'})

    @app.get('/api/kh/language/config')
    async def config(request: Request):
        return {'data':service.config(get_user(request))}

    @app.put('/api/kh/language/config')
    async def save_config(request: Request):
        user=get_user(request)
        return {'data':service.save_config(user,await body(request))}

    @app.post('/api/kh/language/config/test')
    async def test_config(request: Request):
        user=get_user(request)
        service.admin(user)
        value=await body(request)
        return task_response(await service.create(user,value.get('kind'),{},test=True))
    return service
