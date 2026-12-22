"""Management API for the audited built-in plugin; no arbitrary install surface."""
import os
from fastapi import Request

from ..content import json_body
from ..identity import get_user
from ..store import ApiError
from .registry import PluginRegistry, require_enabled


def register(app, assistant_service):
    registry = PluginRegistry(assistant_service.store)
    app.state.plugins = registry

    @app.get('/api/kh/plugins')
    async def plugins(request: Request):
        get_user(request)
        return {'data': [registry.get()]}

    async def change(request, enabled):
        user = get_user(request)
        assistant_service.store.require_admin(assistant_service.store.current_user(user))
        if (await json_body(request)).get('confirm') is not True:
            raise ApiError('CONFIRM_REQUIRED', '请确认变更插件启用状态', 422)
        result = registry.set_enabled(enabled)
        if not enabled:
            await assistant_service.runtime.close()
            await assistant_service.upstream.close()
            # Revoke orphan leases too, including tokens from the retired host.
            assistant_service.store.execute('DELETE FROM kh_assistant_tokens')
        return {'data': result}

    @app.post('/api/kh/plugins/knowhub-bot/enable')
    @app.post('/api/kh/plugins/ds-bot/enable')
    async def enable(request: Request):
        return await change(request, True)

    @app.post('/api/kh/plugins/knowhub-bot/disable')
    @app.post('/api/kh/plugins/ds-bot/disable')
    async def disable(request: Request):
        return await change(request, False)

    @app.get('/api/kh/plugins/knowhub-bot/status')
    @app.get('/api/kh/plugins/ds-bot/status')
    async def status(request: Request, library_id: str | None = None):
        user = get_user(request)
        result = registry.get()
        if '/ds-bot/' in request.url.path:
            if result['enabled']:
                result['runtime'] = assistant_service.upstream.status(user, '*', request.cookies['kh_session'])
        elif library_id:
            assistant_service.authorize(user, library_id)
            if result['enabled']:
                manager = assistant_service.upstream if '/ds-bot/' in request.url.path else assistant_service.runtime
                result['runtime'] = manager.status(user, library_id, request.cookies['kh_session'])
        return {'data': result}

    @app.post('/api/kh/plugins/knowhub-bot/open')
    @app.post('/api/kh/plugins/ds-bot/open')
    async def open_plugin(request: Request):
        user = get_user(request)
        require_enabled(assistant_service.store)
        library_id = (await json_body(request)).get('library_id')
        if '/ds-bot/' in request.url.path:
            base = os.getenv('KNOWHUB_ASSISTANT_API_URL') or f"http://127.0.0.1:{request.scope['server'][1]}"
            return {'data': await assistant_service.upstream.prepare(user, '*', request.cookies['kh_session'], base)}
        if not isinstance(library_id, str) or not library_id:
            raise ApiError('INVALID_INPUT', '请选择知识库', 422)
        return {'data': await assistant_service.runtime.prepare(user, library_id, request.cookies['kh_session'])}
