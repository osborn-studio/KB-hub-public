"""Read-only Feishu connection diagnostics. Does not write tasks or calendar events."""
import json
import threading
import time

import httpx
from fastapi import Request

from .identity import get_user
from .secrets import decrypt_key
from .store import ApiError, now


class FeishuConnection:
    def __init__(self, store):
        self.store = store
        self.lock = threading.Lock()
        self.checked_at = 0.0
        self.last_check = None
        from .feishu_access import FeishuAccess
        self.access = FeishuAccess(store, self.config)

    def config(self):
        path = self.store.root / 'feishu-sync.private.json'
        if not path.exists():
            return {}
        try:
            value = json.loads(path.read_text(encoding='utf-8'))
            if not isinstance(value, dict):
                raise ValueError()
            return value
        except (ValueError, OSError):
            raise ApiError('FEISHU_CONFIG_INVALID', '飞书私密配置不可读取，请检查服务端配置', 503)

    def status(self, user):
        user = self.access.actor(user)
        config = self.config()
        return {'app_id': config.get('app_id', ''), 'has_secret': bool(config.get('app_secret_encrypted')),
                'calendar_name': (self.access.account(user) or {}).get('display_name', ''), 'local_area': '我的待办 / 飞书日程',
                'sync_enabled': bool(getattr(self, 'sync', None) and self.sync.row(user)[0].get('enabled')), 'phase': 'personal_sync', 'last_check': self.last_check if user.get('role') == 'admin' else None,
                'account': self.access.status(user)}

    def check(self, user):
        self.store.require_admin(self.store.current_user(user))
        if not self.lock.acquire(blocking=False):
            raise ApiError('FEISHU_CHECK_BUSY', '正在检查飞书连接，请稍后再试', 409)
        try:
            if self.last_check and time.monotonic() - self.checked_at < 30:
                return self.status(user)
            config = self.config()
            if not config.get('app_id') or not config.get('app_secret_encrypted'):
                raise ApiError('FEISHU_NOT_CONFIGURED', '尚未配置飞书应用', 409)
            report = {'checked_at': now(), 'app_valid': False, 'resources': []}
            try:
                with httpx.Client(base_url='https://open.feishu.cn/open-apis/', timeout=10) as client:
                    auth = client.post('auth/v3/tenant_access_token/internal', json={
                        'app_id': config['app_id'], 'app_secret': decrypt_key(self.store, config['app_secret_encrypted'])}).json()
                    report['auth_code'] = auth.get('code')
                    report['app_valid'] = auth.get('code') == 0 and bool(auth.get('tenant_access_token'))
                    if report['app_valid']:
                        client.headers['Authorization'] = 'Bearer ' + auth['tenant_access_token']
                        for key, path, fields in (
                            ('calendars', 'calendar/v4/calendars', ('calendar_id', 'summary', 'role')),
                            ('tasklists', 'task/v2/tasklists', ('guid', 'name')),
                        ):
                            result = client.get(path, params={'page_size': 50}).json()
                            data = result.get('data') or {}
                            items = (data.get('calendar_list') if key == 'calendars' else data.get('items')) or []
                            report['resources'].append({'name': key, 'code': result.get('code'),
                                'accessible': result.get('code') == 0,
                                'items': [{field: item.get(field) for field in fields} for item in items[:50]],
                                'has_more': bool(data.get('has_more'))})
            except (httpx.HTTPError, ValueError):
                raise ApiError('FEISHU_UNREACHABLE', '飞书连接失败或响应异常，请稍后重试', 502)
            # Keep only safe fields. Never return/store upstream messages, secrets or access tokens.
            self.last_check = report
            self.checked_at = time.monotonic()
            return self.status(user)
        finally:
            self.lock.release()


def register(app, store):
    service = FeishuConnection(store)
    app.state.feishu = service
    from .feishu_access import register_access
    register_access(app, service)
    if hasattr(app.state, 'notes_tasks'):
        from .feishu_sync import register_sync
        register_sync(app, service)

    @app.get('/api/kh/admin/feishu-connection')
    def status(request: Request):
        return {'data': service.status(get_user(request))}

    @app.post('/api/kh/admin/feishu-connection/check')
    def check(request: Request):
        return {'data': service.check(get_user(request))}
