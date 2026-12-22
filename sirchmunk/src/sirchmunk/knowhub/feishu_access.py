"""Account-bound Feishu OAuth and paginated calendar/task reads."""
import base64
import hashlib
import json
import secrets
import threading
import time
from urllib.parse import quote, urlencode, urlsplit

import httpx
from fastapi import Request
from fastapi.responses import RedirectResponse

from .identity import get_user
from .secrets import decrypt_key, encrypt_key
from .store import ApiError, now

API_ROOT = 'https://open.feishu.cn/open-apis/'
AUTHORIZE_URL = 'https://accounts.feishu.cn/open-apis/authen/v1/authorize'
CALLBACK = '/api/kh/feishu/oauth/callback'
WRITE_SCOPES = ('calendar:calendar.event:create', 'calendar:calendar.event:update', 'task:task:write')
SCOPES = ('offline_access', 'calendar:calendar:readonly', 'task:task:read', 'task:tasklist:read', *WRITE_SCOPES)
NONCE_COOKIE = 'kh_feishu_oauth'


class FeishuAccess:
    def __init__(self, store, config):
        self.store, self.config = store, config
        self.lock = threading.RLock()
        self.pending = {}
        self.epochs = {}
        self.tenant = None
        store.execute('''CREATE TABLE IF NOT EXISTS kh_feishu_accounts(
            user_id TEXT PRIMARY KEY,app_id TEXT NOT NULL,credentials TEXT NOT NULL,
            display_name TEXT NOT NULL DEFAULT '',calendar_id TEXT NOT NULL DEFAULT '',
            tasklist_id TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL)''')

    def actor(self, user):
        user = self.store.current_user(user)
        if not user or not user.get('active'):
            raise ApiError('AUTH_REQUIRED', '请先登录自己的账号', 401)
        return user

    def account(self, user):
        return self.store.one('SELECT * FROM kh_feishu_accounts WHERE user_id=? AND app_id=?',
                              (user['id'], self.config().get('app_id', '')))

    def status(self, user):
        self.actor(user)
        row = self.account(user)
        granted = json.loads(decrypt_key(self.store, row['credentials'])).get('scope', '').split() if row else []
        return {'connected': bool(row), 'display_name': row['display_name'] if row else '',
                'calendar_id': row['calendar_id'] if row else '', 'tasklist_id': row['tasklist_id'] if row else '',
                'scopes': granted, 'write_ready': all(s in granted for s in WRITE_SCOPES)}

    def _json(self, method, path, *, token=None, payload=None, params=None):
        try:
            with httpx.Client(base_url=API_ROOT, timeout=15, follow_redirects=False) as client:
                response = client.request(method, path, json=payload, params=params,
                                          headers={'Authorization': 'Bearer '+token} if token else {})
                data = response.json()
            if not isinstance(data, dict):
                raise ValueError()
        except (httpx.HTTPError, ValueError):
            raise ApiError('FEISHU_UNREACHABLE', '飞书暂时无法访问，请重试', 502)
        if response.status_code >= 400 or data.get('code', 0) != 0 or data.get('error'):
            code = data.get('code')
            # Upstream messages may contain credentials or account details. Return only numeric codes.
            label = str(code) if isinstance(code, int) else '请求失败'
            if code in (99991661, 99991663, 99991664, 99991668, 20003, 20004, 20005, 20026):
                raise ApiError('FEISHU_REAUTHORIZE', '飞书授权已失效，请重新授权个人账号', 409)
            if code in (99991672, 99991679, 1470403):
                raise ApiError('FEISHU_PERMISSION', f'飞书权限不足（{label}），请确认应用已发布并重新授权个人账号', 403)
            raise ApiError('FEISHU_API_ERROR', f'飞书请求未通过（{label}），请检查授权或稍后重试', 502)
        return data

    def _app_credentials(self):
        config = self.config()
        if not config.get('app_id') or not config.get('app_secret_encrypted'):
            raise ApiError('FEISHU_NOT_CONFIGURED', '尚未配置飞书应用', 409)
        return config['app_id'], decrypt_key(self.store, config['app_secret_encrypted'])

    def tenant_token(self):
        app_id, secret = self._app_credentials()
        config_key = hashlib.sha256((app_id+secret).encode()).hexdigest()
        with self.lock:
            if self.tenant and self.tenant['key'] == config_key and self.tenant['expires'] > time.time()+90:
                return self.tenant['token']
            result = self._json('POST', 'auth/v3/tenant_access_token/internal', payload={'app_id': app_id, 'app_secret': secret})
            if not result.get('tenant_access_token'):
                raise ApiError('FEISHU_TOKEN_MISSING', '飞书未返回应用凭据', 502)
            self.tenant = {'key': config_key, 'token': result['tenant_access_token'],
                           'expires': time.time()+int(result.get('expire') or 0)}
            return result['tenant_access_token']

    def registration(self, user):
        self.actor(user)
        app_id, _ = self._app_credentials()
        result = self._json('GET', f'application/v6/applications/{quote(app_id, safe="")}',
                            token=self.tenant_token(), params={'lang': 'zh_cn'})
        app = (result.get('data') or {}).get('app') or {}
        self.actor(user)
        return {'app_id': app.get('app_id', app_id), 'app_name': app.get('app_name', ''),
                'redirect_urls': app.get('redirect_urls') or [],
                'allow_refresh_token': bool(app.get('allow_refresh_token'))}

    def begin(self, user, session, origin):
        user = self.actor(user)
        app_id, _ = self._app_credentials()
        parsed = urlsplit(origin)
        # Local development is loopback-only; remote deployments must configure an HTTPS callback.
        redirect = self.config().get('redirect_uri') or origin.rstrip('/')+CALLBACK
        target = urlsplit(redirect)
        if target.path != CALLBACK or target.query or target.fragment or target.username or target.password or (
                target.scheme != 'https' and not (target.scheme == 'http' and target.hostname in ('127.0.0.1', 'localhost', '::1'))):
            raise ApiError('FEISHU_REDIRECT_INVALID', '请在服务端配置 HTTPS 授权返回地址；本机可使用 localhost', 422)
        if parsed.netloc != target.netloc or parsed.scheme != target.scheme:
            raise ApiError('FEISHU_REDIRECT_ORIGIN', '请从已配置的授权返回地址所在站点打开设置', 422)
        registration = self.registration(user)
        if redirect not in [url.split('#')[0].split('?')[0] for url in registration['redirect_urls']]:
            raise ApiError('FEISHU_REDIRECT_UNREGISTERED',
                           f'飞书应用 {registration["app_name"]}（{app_id}）尚未登记当前返回地址。请在该应用的安全设置中保存地址，并检查待发布修改。', 409)
        state, nonce, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(32), secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
        with self.lock:
            self.epochs[user['id']] = self.epochs.get(user['id'], 0)+1
            self.pending = {key: value for key, value in self.pending.items()
                            if value['expires'] > time.time() and value['user_id'] != user['id']}
            self.pending[hashlib.sha256(state.encode()).hexdigest()] = {
                'user_id': user['id'], 'session_hash': hashlib.sha256(session.encode()).hexdigest(),
                'nonce_hash': hashlib.sha256(nonce.encode()).hexdigest(), 'verifier': verifier,
                'redirect': redirect, 'expires': time.time()+600, 'app_id': app_id, 'epoch': self.epochs[user['id']]}
        url = AUTHORIZE_URL+'?'+urlencode({'client_id': app_id, 'response_type': 'code', 'redirect_uri': redirect,
            'scope': ' '.join(SCOPES), 'state': state, 'code_challenge': challenge,
            'code_challenge_method': 'S256', 'prompt': 'consent'})
        return {'url': url, 'redirect_uri': redirect}, nonce

    def finish(self, state, nonce, code, denied=False):
        if not state or len(state) > 256 or not nonce or len(nonce) > 256:
            raise ApiError('FEISHU_STATE_INVALID', '授权请求无效，请从设置重新开始', 409)
        key = hashlib.sha256(state.encode()).hexdigest()
        with self.lock:
            pending = self.pending.get(key)
            if not pending or pending['expires'] < time.time() or not secrets.compare_digest(
                    pending['nonce_hash'], hashlib.sha256(nonce.encode()).hexdigest()):
                raise ApiError('FEISHU_STATE_INVALID', '授权请求过期或浏览器不匹配，请重新开始', 409)
            del self.pending[key]
        user = self.store.one('''SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id
            WHERE u.id=? AND s.token_hash=? AND s.expires_at>?''',
            (pending['user_id'], pending['session_hash'], time.time()))
        if not user:
            raise ApiError('FEISHU_STATE_INVALID', '原登录会话已失效，请登录后重新授权', 409)
        self.actor(user)
        if denied:
            return False
        if not code or len(code) > 2048:
            raise ApiError('FEISHU_CODE_INVALID', '未收到飞书授权码，请重试', 422)
        app_id, secret = self._app_credentials()
        if app_id != pending['app_id']:
            raise ApiError('FEISHU_STATE_INVALID', '飞书应用配置已变化，请重新授权', 409)
        result = self._json('POST', 'authen/v2/oauth/token', payload={'grant_type': 'authorization_code',
            'client_id': app_id, 'client_secret': secret, 'code': code, 'redirect_uri': pending['redirect'],
            'code_verifier': pending['verifier']})
        tokens = result.get('data') or result
        if not tokens.get('access_token'):
            raise ApiError('FEISHU_TOKEN_MISSING', '飞书未返回个人授权，请重新授权', 502)
        profile = self._json('GET', 'authen/v1/user_info', token=tokens['access_token']).get('data') or {}
        tokens['subject'] = profile.get('open_id', '')
        with self.lock:
            if self.epochs.get(user['id']) != pending['epoch']:
                raise ApiError('FEISHU_STATE_INVALID', '授权请求已取消或被替换，请重新开始', 409)
            self._save_tokens(user, tokens, app_id, str(profile.get('name') or '飞书用户'))
            self.epochs[user['id']] += 1
        return True

    def _save_tokens(self, user, tokens, app_id, name=None, previous=None):
        self.actor(user)
        try:
            expires = max(0, int(tokens.get('expires_in', 0)))
        except (TypeError, ValueError):
            raise ApiError('FEISHU_TOKEN_INVALID', '飞书返回的授权有效期无效，请重试', 502)
        old = self.account(user)
        old_tokens = json.loads(decrypt_key(self.store, old['credentials'])) if old else {}
        value = {'access_token': tokens['access_token'], 'refresh_token': tokens.get('refresh_token') or (previous or {}).get('refresh_token', ''),
                 'expires_at': time.time()+expires, 'scope': tokens.get('scope', (previous or {}).get('scope', '')),
                 'subject': tokens.get('subject') or (previous or {}).get('subject', '')}
        encrypted = encrypt_key(self.store, json.dumps(value))
        self.store.execute('''INSERT INTO kh_feishu_accounts(user_id,app_id,credentials,display_name,updated_at) VALUES(?,?,?,?,?)
            ON CONFLICT(user_id) DO UPDATE SET app_id=excluded.app_id,credentials=excluded.credentials,
            display_name=excluded.display_name,updated_at=excluded.updated_at''',
            (user['id'], app_id, encrypted, name or (self.account(user) or {}).get('display_name', ''), now()))
        # A fresh authorization may use a different Feishu account. Never retain its
        # predecessor's resource bindings. Token refreshes preserve the bindings.
        if previous is None and (not value['subject'] or old_tokens.get('subject') != value['subject']):
            self.store.execute("UPDATE kh_feishu_accounts SET calendar_id='',tasklist_id='' WHERE user_id=?", (user['id'],))

    def token(self, user, personal=False):
        user = self.actor(user)
        with self.lock:
            row = self.account(user)
            app_id, secret = self._app_credentials()
            if not row:
                if personal:
                    raise ApiError('FEISHU_USER_REQUIRED', '请先授权飞书个人账号，才能读取个人任务', 409)
                return self.tenant_token(), 'app'
            tokens = json.loads(decrypt_key(self.store, row['credentials']))
            if tokens.get('expires_at', 0) <= time.time()+90:
                if not tokens.get('refresh_token'):
                    raise ApiError('FEISHU_REAUTHORIZE', '飞书授权已到期，请重新授权个人账号', 409)
                result = self._json('POST', 'authen/v2/oauth/token', payload={'grant_type': 'refresh_token',
                    'client_id': app_id, 'client_secret': secret, 'refresh_token': tokens['refresh_token']})
                refreshed = result.get('data') or result
                if not refreshed.get('access_token'):
                    raise ApiError('FEISHU_REAUTHORIZE', '飞书授权续期失败，请重新授权个人账号', 409)
                self._save_tokens(user, refreshed, app_id, previous=tokens)
                tokens = refreshed
            return tokens['access_token'], 'user'

    def read(self, user, kind, *, page_token='', calendar_id='', tasklist_id='', start=None, end=None):
        self.actor(user)
        epoch = self.epochs.get(user['id'], 0)
        if len(page_token) > 4096:
            raise ApiError('INVALID_INPUT', '分页参数过长', 422)
        params = {'page_size': 50}
        if page_token:
            params['page_token'] = page_token
        fields = ()
        if kind == 'calendars':
            path, item_key, fields = 'calendar/v4/calendars', 'calendar_list', ('calendar_id', 'summary', 'role', 'type')
        elif kind == 'tasklists':
            path, item_key, fields = 'task/v2/tasklists', 'items', ('guid', 'name')
        elif kind == 'events':
            if not calendar_id or len(calendar_id) > 300 or start is None or end is None or not 0 < end-start <= 93*86400:
                raise ApiError('INVALID_INPUT', '请选择日历和不超过 93 天的日期范围', 422)
            path, item_key = f'calendar/v4/calendars/{quote(calendar_id, safe="")}/events', 'items'
            params.update({'start_time': str(start), 'end_time': str(end)})
            fields = ('event_id', 'summary', 'start_time', 'end_time', 'status', 'is_all_day')
        elif kind == 'tasks':
            if len(tasklist_id) > 300:
                raise ApiError('INVALID_INPUT', '任务清单参数无效', 422)
            path = f'task/v2/tasklists/{quote(tasklist_id, safe="")}/tasks' if tasklist_id else 'task/v2/tasks'
            if not tasklist_id:
                params['type'] = 'my_tasks'
            item_key, fields = 'items', ('guid', 'summary', 'start', 'due', 'completed_at')
        else:
            raise ApiError('INVALID_INPUT', '未知飞书资源', 422)
        token, identity = self.token(user, personal=True)
        if kind == 'events':
            self.own_calendar(user, calendar_id, token)
        data = self._json('GET', path, token=token, params=params).get('data') or {}
        self.actor(user)
        if self.epochs.get(user['id'], 0) != epoch:
            raise ApiError('FEISHU_ACCOUNT_CHANGED', '飞书账号连接已变化，请刷新数据', 409)
        rows = data.get(item_key) or []
        if kind == 'calendars':
            rows = [r for r in rows if r.get('role') == 'owner' and r.get('type') == 'primary']
        return {'items': [{field: row.get(field) for field in fields} for row in rows],
                'has_more': bool(data.get('has_more')), 'page_token': data.get('page_token') or '', 'identity': identity}

    def bind(self, user, calendar_id, tasklist_id):
        self.actor(user)
        token, _ = self.token(user, personal=True)
        epoch = self.epochs.get(user['id'], 0)
        for value in (calendar_id, tasklist_id):
            if not isinstance(value, str) or len(value) > 300:
                raise ApiError('INVALID_INPUT', '飞书资源参数无效', 422)
        if calendar_id:
            self.own_calendar(user, calendar_id, token)
        if tasklist_id:
            self._json('GET', f'task/v2/tasklists/{quote(tasklist_id, safe="")}', token=token)
        with self.lock:
            self.actor(user)
            if self.epochs.get(user['id'], 0) != epoch or not self.account(user):
                raise ApiError('FEISHU_ACCOUNT_CHANGED', '飞书账号连接已变化，请刷新数据', 409)
            self.store.execute('UPDATE kh_feishu_accounts SET calendar_id=?,tasklist_id=?,updated_at=? WHERE user_id=?',
                               (calendar_id, tasklist_id, now(), user['id']))
        return self.status(user)

    def own_calendar(self, user, calendar_id, token):
        self.actor(user)
        # GET /calendars/:id omits the caller's role. Use the user-scoped list,
        # whose role + primary type establish ownership; never trust a client ID.
        page = ''
        for _ in range(10):
            result = self._json('GET', 'calendar/v4/calendars', token=token,
                                params={'page_size': 50, 'page_token': page}).get('data') or {}
            for calendar in result.get('calendar_list') or []:
                if calendar.get('calendar_id') == calendar_id:
                    if calendar.get('role') == 'owner' and calendar.get('type') == 'primary':
                        return calendar
                    raise ApiError('FEISHU_PRIVATE_ONLY', '只能连接本人拥有的主日历', 403)
            if not result.get('has_more'):
                break
            page = result.get('page_token') or ''
        raise ApiError('FEISHU_PRIVATE_ONLY', '只能连接本人拥有的主日历', 403)

    def subject(self, user):
        token, _ = self.token(user, personal=True)
        row = self.account(user)
        if not row:
            raise ApiError('FEISHU_USER_REQUIRED', '请先连接自己的飞书账号', 409)
        value = json.loads(decrypt_key(self.store, row['credentials']))
        if not value.get('subject'):
            profile = self._json('GET', 'authen/v1/user_info', token=token).get('data') or {}
            if not profile.get('open_id'):
                raise ApiError('FEISHU_REAUTHORIZE', '无法确认个人身份，请重新授权', 409)
            value['subject'] = profile['open_id']
            self.store.execute('UPDATE kh_feishu_accounts SET credentials=? WHERE user_id=?',
                               (encrypt_key(self.store, json.dumps(value)), user['id']))
        return value['subject']


def register_access(app, service):
    access = service.access

    @app.get('/api/kh/admin/feishu-connection/registration')
    def registration(request: Request):
        return {'data': access.registration(get_user(request))}

    @app.post('/api/kh/admin/feishu-connection/authorize')
    def authorize(request: Request):
        from fastapi.responses import JSONResponse
        data, nonce = access.begin(get_user(request), request.cookies.get('kh_session', ''), str(request.base_url).rstrip('/'))
        response = JSONResponse({'data': data}, headers={'Cache-Control': 'no-store'})
        response.set_cookie(NONCE_COOKIE, nonce, max_age=600, path='/api/kh/feishu/oauth', httponly=True,
                            secure=request.url.scheme=='https', samesite='lax')
        return response

    @app.get(CALLBACK)
    def callback(request: Request, state: str = '', code: str = '', error: str = ''):
        try:
            ok = access.finish(state, request.cookies.get(NONCE_COOKIE, ''), code, bool(error))
            status = 'connected' if ok else 'denied'
        except ApiError as exc:
            status = 'failed&feishu_error='+quote(exc.code, safe='')
        response = RedirectResponse('/settings?tab=feishu&feishu_auth='+status, status_code=303,
                                    headers={'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'})
        response.delete_cookie(NONCE_COOKIE, path='/api/kh/feishu/oauth')
        return response

    @app.get('/api/kh/admin/feishu-connection/resources/{kind}')
    def resources(request: Request, kind: str, page_token: str = '', calendar_id: str = '', tasklist_id: str = '', start: int | None = None, end: int | None = None):
        return {'data': access.read(get_user(request), kind, page_token=page_token, calendar_id=calendar_id,
                                   tasklist_id=tasklist_id, start=start, end=end)}

    @app.post('/api/kh/admin/feishu-connection/binding')
    async def binding(request: Request):
        user = get_user(request)
        try:
            body = await request.json()
        except ValueError:
            raise ApiError('INVALID_INPUT', '请求内容必须为 JSON 对象', 422)
        if not isinstance(body, dict):
            raise ApiError('INVALID_INPUT', '请求参数无效', 422)
        # External requests are blocking; keep them off the event loop.
        from starlette.concurrency import run_in_threadpool
        return {'data': await run_in_threadpool(access.bind, user, body.get('calendar_id', ''), body.get('tasklist_id', ''))}

    @app.post('/api/kh/admin/feishu-connection/disconnect')
    def disconnect(request: Request):
        user = access.actor(get_user(request))
        with access.lock:
            access.epochs[user['id']] = access.epochs.get(user['id'], 0)+1
            access.store.execute('DELETE FROM kh_feishu_accounts WHERE user_id=?', (user['id'],))
            access.pending = {k:v for k,v in access.pending.items() if v['user_id'] != user['id']}
            sync = getattr(service, 'sync', None)
            if sync:
                config, state = sync.row(user)
                if config:
                    sync.save_config(user, {**config, 'enabled': False}, {**state, 'errors': [], 'error_count': 0})
        return {'data': access.status(user)}
