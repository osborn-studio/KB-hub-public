"""Cookie identity, organization, company permissions and shared model settings."""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from contextlib import contextmanager
from urllib.parse import urlsplit

from fastapi import Request
from fastapi.responses import JSONResponse

from .store import ApiError, now, uid

USER_FIELDS = 'id,username,name,role,active,department_id,created_at,updated_at'
PURPOSES = ('qa', 'summary', 'classification', 'tags', 'wiki')


def password_hash(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
    return f'scrypt${salt}${digest}'


def password_matches(password: str, encoded: str) -> bool:
    try:
        algorithm, salt, expected = encoded.split('$')
        if algorithm != 'scrypt':
            return False
        actual = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def get_user(request: Request) -> dict:
    token = request.cookies.get('kh_session', '')
    if not token or len(token) > 256:
        raise ApiError('AUTH_REQUIRED', '请先登录', 401)
    row = request.app.state.store.one(
        'SELECT u.id,u.username,u.name,u.role,u.active,u.department_id FROM sessions s '
        'JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',
        (hashlib.sha256(token.encode()).hexdigest(), time.time()))
    if row is None:
        raise ApiError('AUTH_REQUIRED', '会话已失效，请重新登录', 401)
    if not row['active'] and request.url.path not in ('/api/kh/me', '/api/kh/logout'):
        raise ApiError('ACCOUNT_DISABLED', '账号已停用，请联系管理员', 403)
    return row


def _text(data, key, default=None, limit=200, required=True):
    value = data.get(key, default)
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        raise ApiError('INVALID_INPUT', f'{key} 格式不正确', 422)
    return value.strip()


def _boolean(value, key):
    if not isinstance(value, bool) and value not in (0, 1):
        raise ApiError('INVALID_INPUT', f'{key} 必须为布尔值', 422)
    return int(bool(value))


async def _body(request):
    try:
        value = await request.json()
    except (ValueError, UnicodeDecodeError):
        raise ApiError('INVALID_INPUT', '请求内容必须为 JSON 对象', 422)
    if not isinstance(value, dict):
        raise ApiError('INVALID_INPUT', '请求内容必须为 JSON 对象', 422)
    return value


def _password(data):
    value = data.get('password')
    if not isinstance(value, str) or not 10 <= len(value) <= 1024:
        raise ApiError('INVALID_PASSWORD', '密码长度需为 10–1024 个字符', 422)
    return password_hash(value)


def _model_public(row):
    out = {k: v for k, v in row.items() if k not in ('key_cipher', 'test_json')}
    out['key_configured'] = bool(row.get('key_cipher'))
    out['enabled'] = bool(row.get('enabled'))
    out['test_result'] = json.loads(row['test_json']) if row.get('test_json') else None
    return out


def _model_values(store, data, current=None):
    from .secrets import encrypt_key
    current = current or {}
    row = {}
    for field in ('name', 'base_url', 'model'):
        row[field] = _text(data, field, current.get(field), limit=2048 if field == 'base_url' else 200)
    row['provider'] = _text(data, 'provider', current.get('provider', 'openai'))
    if row['provider'] not in ('openai', 'deepseek', 'openai-compatible'):
        raise ApiError('UNSUPPORTED_PROVIDER', '请选择 OpenAI 兼容协议或 DeepSeek', 422)
    try:
        parsed = urlsplit(row['base_url'])
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError()
        parsed.port
    except ValueError:
        raise ApiError('INVALID_URL', 'Base URL 需为不含账号、密钥、查询参数的 HTTP(S) 地址', 422)
    row['base_url'] = row['base_url'].rstrip('/')
    row['enabled'] = _boolean(data.get('enabled', current.get('enabled', True)), 'enabled')
    key = data.get('api_key', '')
    if not isinstance(key, str) or len(key) > 8192:
        raise ApiError('INVALID_INPUT', 'API Key 格式不正确', 422)
    row['key_cipher'] = encrypt_key(store, key.strip()) if key.strip() else current.get('key_cipher', '')
    return row


def _snapshot_save(store, row):
    # Encryption is retained in immutable versions; plaintext keys never enter SQLite.
    store.execute('INSERT INTO model_versions VALUES(?,?,?,?)',
                  (row['id'], row['version'], json.dumps({k: row[k] for k in ('id', 'version', 'provider', 'base_url', 'model', 'key_cipher', 'enabled')}, ensure_ascii=False), now()))


def bootstrap(store):
    """Create the first admin only with explicit deployment credentials."""
    username = os.environ.get('KNOWHUB_ADMIN_USERNAME', '').strip()
    password = os.environ.get('KNOWHUB_ADMIN_PASSWORD', '')
    if username and password and not store.one("SELECT id FROM users WHERE role='admin' AND active=1"):
        hashed = _password({'password': password})
        with store.tx():
            if not store.one("SELECT id FROM users WHERE role='admin' AND active=1"):
                if store.one('SELECT id FROM users WHERE username=?', (username,)):
                    raise RuntimeError('Bootstrap administrator username is already assigned')
                store.execute('INSERT INTO users(id,username,name,password_hash,role,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
                              (uid('usr'), username, os.environ.get('KNOWHUB_ADMIN_NAME', '管理员'), hashed, 'admin', now(), now()))
    api_key = os.environ.get('LLM_API_KEY', '')
    base_url = os.environ.get('LLM_BASE_URL', '')
    model = os.environ.get('LLM_MODEL_NAME', '')
    if api_key and base_url and model and not store.one('SELECT id FROM models LIMIT 1'):
        values = _model_values(store, {'name': '部署共享模型', 'api_key': api_key, 'base_url': base_url, 'model': model})
        row = dict(values, id=uid('model'), version=1, created_at=now(), updated_at=now())
        with store.tx():
            if not store.one('SELECT id FROM models LIMIT 1'):
                store.execute('INSERT INTO models(id,name,provider,base_url,model,key_cipher,enabled,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
                              tuple(row[k] for k in ('id', 'name', 'provider', 'base_url', 'model', 'key_cipher', 'enabled', 'version', 'created_at', 'updated_at')))
                _snapshot_save(store, row)
                for purpose in PURPOSES:
                    store.execute('INSERT INTO model_bindings VALUES(?,?)', (purpose, row['id']))


def register(app, store):
    login_attempts = {}
    dummy_hash = password_hash(secrets.token_urlsafe(32))

    def admin(request):
        user = get_user(request)
        store.require_admin(user)
        return user

    @contextmanager
    def admin_tx(request):
        # A role or session may change while the request body/network call awaits.
        # Refresh inside the same transaction that protects the mutation.
        with store.tx():
            yield admin(request)

    def department(value):
        if value is not None and (not isinstance(value, str) or not store.one('SELECT id FROM departments WHERE id=?', (value,))):
            raise ApiError('INVALID_DEPARTMENT', '所选部门不存在', 422)
        return value

    @app.post('/api/kh/login')
    async def login(request: Request):
        data = await _body(request)
        username = _text(data, 'username')
        password = data.get('password', '')
        if not isinstance(password, str) or len(password) > 1024:
            raise ApiError('INVALID_CREDENTIALS', '账号或密码错误', 401)
        # Bound repeated guesses without persisting credentials or untrusted headers.
        bucket = (request.client.host if request.client else '', username.casefold())
        stamp = time.monotonic()
        attempts = [t for t in login_attempts.get(bucket, []) if t > stamp - 300]
        if len(attempts) >= 20:
            raise ApiError('LOGIN_RATE_LIMIT', '尝试次数过多，请稍后再试', 429)
        row = store.one('SELECT * FROM users WHERE username=?', (username,))
        valid = password_matches(password, row['password_hash'] if row else dummy_hash)
        if not row or not valid:
            login_attempts[bucket] = attempts + [stamp]
            if len(login_attempts) > 10000:
                login_attempts.clear()
            raise ApiError('INVALID_CREDENTIALS', '账号或密码错误', 401)
        login_attempts.pop(bucket, None)
        if not row['active']:
            raise ApiError('ACCOUNT_DISABLED', '账号已停用，请联系管理员', 403)
        token = secrets.token_urlsafe(48)
        old_token = request.cookies.get('kh_session')
        with store.tx():
            store.execute('DELETE FROM sessions WHERE expires_at<=?', (time.time(),))
            if old_token:
                store.execute('DELETE FROM sessions WHERE token_hash=?', (hashlib.sha256(old_token.encode()).hexdigest(),))
            store.execute('INSERT INTO sessions VALUES(?,?,?,?)',
                          (hashlib.sha256(token.encode()).hexdigest(), row['id'], time.time() + 43200, now()))
            store.audit(row, 'login', 'user', row['id'], 'company', {'result': 'success'})
        profile={k: row[k] for k in ('id', 'username', 'name', 'role', 'active', 'department_id')}
        response = JSONResponse({'data':profile})
        response.set_cookie('kh_session', token, httponly=True, samesite='strict', secure=os.getenv('KNOWHUB_COOKIE_SECURE', '').lower() in ('1', 'true'), max_age=43200, path='/')
        response.headers['Cache-Control'] = 'no-store'
        return response

    @app.post('/api/kh/logout')
    async def logout(request: Request):
        token = request.cookies.get('kh_session', '')
        store.execute('DELETE FROM sessions WHERE token_hash=?', (hashlib.sha256(token.encode()).hexdigest(),))
        response = JSONResponse({'data': {'ok': True}})
        response.delete_cookie('kh_session', path='/', httponly=True, samesite='strict')
        return response

    @app.get('/api/kh/me')
    async def me(request: Request):
        user=get_user(request)
        return {'data': user}

    @app.get('/api/kh/members')
    async def members(request: Request):
        admin(request)
        return {'data': store.all(f'SELECT {USER_FIELDS} FROM users ORDER BY created_at,id')}

    @app.post('/api/kh/members')
    async def create_member(request: Request):
        actor, data = admin(request), await _body(request)
        username, name = _text(data, 'username'), _text(data, 'name', data.get('username'))
        role = data.get('role', 'member')
        if role not in ('member', 'admin'):
            raise ApiError('INVALID_ROLE', '角色不存在', 422)
        hashed = _password(data)
        member_id = uid('usr')
        try:
            with admin_tx(request) as actor:
                dept = department(data.get('department_id'))
                store.execute('INSERT INTO users(id,username,name,password_hash,role,active,department_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
                              (member_id, username, name, hashed, role, _boolean(data.get('active', True), 'active'), dept, now(), now()))
                store.audit(actor, 'member.create', 'user', member_id, 'company')
        except sqlite3.IntegrityError:
            raise ApiError('USERNAME_EXISTS', '该账号已存在', 409)
        return {'data': store.one(f'SELECT {USER_FIELDS} FROM users WHERE id=?', (member_id,))}

    @app.patch('/api/kh/members/{member_id}')
    async def update_member(member_id: str, request: Request):
        actor, data = admin(request), await _body(request)
        hashed = _password(data) if data.get('password') else None
        try:
            with admin_tx(request) as actor:
                row = store.one('SELECT * FROM users WHERE id=?', (member_id,))
                if not row:
                    raise ApiError('UNAVAILABLE')
                role = data.get('role', row['role'])
                active = _boolean(data.get('active', row['active']), 'active')
                if role not in ('admin', 'member'):
                    raise ApiError('INVALID_ROLE', '角色不存在', 422)
                if row['role'] == 'admin' and row['active'] and (role != 'admin' or not active):
                    if store.one("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1")['n'] <= 1:
                        raise ApiError('LAST_ADMIN', '不能停用或降级最后一个有效管理员', 409)
                dept = department(data.get('department_id', row['department_id']))
                store.execute('UPDATE users SET username=?,name=?,password_hash=?,role=?,active=?,department_id=?,updated_at=? WHERE id=?',
                              (_text(data, 'username', row['username']), _text(data, 'name', row['name']), hashed or row['password_hash'], role, active, dept, now(), member_id))
                if hashed:
                    store.execute('DELETE FROM sessions WHERE user_id=?', (member_id,))
                store.audit(actor, 'member.update', 'user', member_id, 'company', {'fields': sorted(k for k in data if k != 'password'), 'password_changed': bool(hashed)})
        except sqlite3.IntegrityError:
            raise ApiError('USERNAME_EXISTS', '该账号已存在', 409)
        return {'data': store.one(f'SELECT {USER_FIELDS} FROM users WHERE id=?', (member_id,))}

    @app.get('/api/kh/departments')
    async def departments(request: Request):
        admin(request)
        return {'data': store.all('SELECT * FROM departments ORDER BY created_at,id')}

    @app.post('/api/kh/departments')
    async def create_department(request: Request):
        actor, data = admin(request), await _body(request)
        did = uid('dept')
        with admin_tx(request) as actor:
            parent = department(data.get('parent_id'))
            store.execute('INSERT INTO departments VALUES(?,?,?,?)', (did, _text(data, 'name'), parent, now()))
            store.audit(actor, 'department.create', 'department', did, 'company')
        return {'data': store.one('SELECT * FROM departments WHERE id=?', (did,))}

    @app.patch('/api/kh/departments/{department_id}')
    async def update_department(department_id: str, request: Request):
        actor, data = admin(request), await _body(request)
        with admin_tx(request) as actor:
            row = store.one('SELECT * FROM departments WHERE id=?', (department_id,))
            if not row:
                raise ApiError('UNAVAILABLE')
            parent = department(data.get('parent_id', row['parent_id']))
            seen, ancestor = {department_id}, parent
            while ancestor:
                if ancestor in seen:
                    raise ApiError('DEPARTMENT_CYCLE', '上级部门不能是自身或下级部门', 409)
                seen.add(ancestor)
                ancestor = store.one('SELECT parent_id FROM departments WHERE id=?', (ancestor,))['parent_id']
            store.execute('UPDATE departments SET name=?,parent_id=? WHERE id=?', (_text(data, 'name', row['name']), parent, department_id))
            store.audit(actor, 'department.update', 'department', department_id, 'company')
        return {'data': store.one('SELECT * FROM departments WHERE id=?', (department_id,))}

    @app.delete('/api/kh/departments/{department_id}')
    async def delete_department(department_id: str, request: Request):
        actor = admin(request)
        with admin_tx(request) as actor:
            department(department_id)
            if store.one('SELECT id FROM users WHERE department_id=?', (department_id,)) or store.one('SELECT id FROM departments WHERE parent_id=?', (department_id,)):
                raise ApiError('DEPARTMENT_IN_USE', '请先调整成员和下级部门归属', 409)
            store.execute("DELETE FROM grants WHERE subject_type='department' AND subject_id=?", (department_id,))
            store.execute('DELETE FROM departments WHERE id=?', (department_id,))
            store.audit(actor, 'department.delete', 'department', department_id, 'company')
        return {'data': {'ok': True}}

    def acl_scope(actor, library_id, folder_id):
        row = store.one('SELECT * FROM libraries WHERE id=?', (library_id,))
        if not row or row['space'] != 'company':
            raise ApiError('UNAVAILABLE')
        store.authorize(actor, library_id, 'manage', folder_id)

    def acl_rows(library_id, folder_id):
        rows = store.all('SELECT g.*,p.allowed AS answer_policy FROM grants g LEFT JOIN grant_answer_policies p '
                         'ON p.grant_id=g.id WHERE g.library_id=? AND g.folder_id IS ?', (library_id, folder_id))
        return [{'subject_type': r['subject_type'], 'subject_id': r['subject_id'],
                 'answer': bool(r['can_read']) and r['answer_policy'] != 0,
                 'answer_policy': None if r['answer_policy'] is None else bool(r['answer_policy']),
                 **{a: bool(r['can_' + a]) for a in ('read', 'upload', 'edit')}} for r in rows]

    @app.get('/api/kh/libraries/{library_id}/permissions')
    async def permissions(library_id: str, request: Request, folder_id: str | None = None):
        actor = admin(request)
        acl_scope(actor, library_id, folder_id)
        return {'data': {'grants': acl_rows(library_id, folder_id), 'folder_id': folder_id, 'inherited': bool(folder_id) and not acl_rows(library_id, folder_id)}}

    @app.put('/api/kh/libraries/{library_id}/permissions')
    async def put_permissions(library_id: str, request: Request, folder_id: str | None = None):
        actor, data = admin(request), await _body(request)
        grants = data.get('grants')
        if not isinstance(grants, list) or len(grants) > 10000:
            raise ApiError('INVALID_INPUT', 'grants 需为授权列表', 422)
        with admin_tx(request) as actor:
            acl_scope(actor, library_id, folder_id)
            previous = {(g['subject_type'], g['subject_id']): g for g in acl_rows(library_id, folder_id)}
            prepared, subjects = [], set()
            for grant in grants:
                if not isinstance(grant, dict):
                    raise ApiError('INVALID_INPUT', '授权格式不正确', 422)
                typ, sid = grant.get('subject_type'), grant.get('subject_id', '')
                if typ not in ('user', 'department', 'everyone') or not isinstance(sid, str):
                    raise ApiError('INVALID_SUBJECT', '授权对象不正确', 422)
                if typ == 'everyone':
                    sid = ''
                elif typ == 'user' and not store.one('SELECT id FROM users WHERE id=?', (sid,)):
                    raise ApiError('INVALID_SUBJECT', '授权成员不存在', 422)
                elif typ == 'department':
                    department(sid)
                if (typ, sid) in subjects:
                    raise ApiError('DUPLICATE_SUBJECT', '请合并相同对象的授权', 422)
                subjects.add((typ, sid))
                flags = [_boolean(grant.get(action, False), action) for action in ('read', 'upload', 'edit')]
                if not flags[0] and any(flags[1:]):
                    raise ApiError('READ_REQUIRED', '上传或编辑授权必须包含读取权限', 422)
                answer = _boolean(grant['answer'], 'answer') if 'answer' in grant else previous.get((typ, sid), {}).get('answer_policy')
                if not flags[0] and answer and 'answer' in grant:
                    raise ApiError('READ_REQUIRED', '可回答必须同时具备可查看权限', 422)
                prepared.append(((uid('grant'), library_id, folder_id, typ, sid, *flags), answer))
            store.execute('DELETE FROM grants WHERE library_id=? AND folder_id IS ?', (library_id, folder_id))
            for row, answer in prepared:
                store.execute('INSERT INTO grants VALUES(?,?,?,?,?,?,?,?)', row)
                if answer is not None:
                    store.execute('INSERT INTO grant_answer_policies VALUES(?,?)', (row[0], int(answer)))
            store.audit(actor, 'permissions.update', 'folder' if folder_id else 'library', folder_id or library_id, 'company', {'library_id': library_id, 'grant_count': len(prepared)})
        return {'data': {'grants': acl_rows(library_id, folder_id)}}

    def member_permissions_snapshot(actor, member_id, library_id, folder_id):
        acl_scope(actor, library_id, folder_id)
        member = store.one(f'SELECT {USER_FIELDS} FROM users WHERE id=?', (member_id,))
        if not member:
            raise ApiError('UNAVAILABLE')
        departments, dept = {}, member['department_id']
        while dept and dept not in departments:
            row = store.one('SELECT * FROM departments WHERE id=?', (dept,))
            if not row:
                break
            departments[dept] = row['name']
            dept = row['parent_id']
        chain = store.folder_chain(library_id, folder_id)
        levels = []
        for fid in [None] + chain:
            rows = acl_rows(library_id, fid)
            matched = []
            for grant in rows:
                typ, sid = grant['subject_type'], grant['subject_id']
                if typ == 'everyone' or (typ == 'user' and sid == member_id) or (typ == 'department' and sid in departments):
                    matched.append({**grant, 'name': '所有公司成员' if typ == 'everyone' else member['name'] if typ == 'user' else departments[sid]})
            levels.append({'folder_id': fid,
                           'name': store.one('SELECT name FROM folders WHERE id=?', (fid,))['name'] if fid else '知识库根目录',
                           'restricted': bool(fid and rows), 'matched': matched})
        direct = next((g for g in acl_rows(library_id, folder_id) if g['subject_type'] == 'user' and g['subject_id'] == member_id), None)
        result = {'member': member, 'library_id': library_id, 'folder_id': folder_id,
                  'direct': direct, 'effective': store.permissions(member, library_id, folder_id),
                  'parent_effective': store.permissions(member, library_id, chain[-2] if len(chain) > 1 else None) if folder_id else None,
                  'public': bool(store.one('SELECT public FROM libraries WHERE id=?', (library_id,))['public']),
                  'levels': levels}
        # Include the whole ACL chain so edits cannot silently overwrite a stale
        # view after another administrator changes inheritance or folder scope.
        revision_data = [result, [acl_rows(library_id, fid) for fid in [None] + chain]]
        result['revision'] = hashlib.sha256(json.dumps(revision_data, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        return result

    @app.get('/api/kh/members/{member_id}/permissions')
    async def get_member_permissions(member_id: str, library_id: str, request: Request, folder_id: str | None = None):
        with admin_tx(request) as actor:
            return {'data': member_permissions_snapshot(actor, member_id, library_id, folder_id)}

    @app.put('/api/kh/members/{member_id}/permissions')
    async def put_member_permissions(member_id: str, library_id: str, request: Request, folder_id: str | None = None):
        admin(request)
        data = await _body(request)
        inherit = _boolean(data.get('inherit', False), 'inherit')
        flags = [_boolean(data.get(action, False), action) for action in ('read', 'upload', 'edit')]
        answer = _boolean(data['answer'], 'answer') if 'answer' in data else None
        if not inherit and not flags[0] and any(flags[1:]):
            raise ApiError('READ_REQUIRED', '上传或编辑授权必须包含读取权限', 422)
        if not inherit and not flags[0] and answer:
            raise ApiError('READ_REQUIRED', '可回答必须同时具备可查看权限', 422)
        with admin_tx(request) as actor:
            current = member_permissions_snapshot(actor, member_id, library_id, folder_id)
            if 'revision' in data and data['revision'] != current['revision']:
                raise ApiError('VERSION_CONFLICT', '权限或成员资料已变化，请重新打开授权面板后保存', 409)
            if answer is None and current['direct']:
                answer = current['direct']['answer_policy']
            store.execute("DELETE FROM grants WHERE library_id=? AND folder_id IS ? AND subject_type='user' AND subject_id=?",
                          (library_id, folder_id, member_id))
            if not inherit:
                grant_id = uid('grant')
                store.execute('INSERT INTO grants VALUES(?,?,?,?,?,?,?,?)',
                              (grant_id, library_id, folder_id, 'user', member_id, *flags))
                if answer is not None:
                    store.execute('INSERT INTO grant_answer_policies VALUES(?,?)', (grant_id, int(answer)))
            store.audit(actor, 'member.permissions.update', 'user', member_id, 'company',
                        {'library_id': library_id, 'folder_id': folder_id, 'inherit': bool(inherit),
                         'before': current['direct'], 'after': None if inherit else {
                             **dict(zip(('read', 'upload', 'edit'), map(bool, flags))), 'answer_policy': answer}})
            return {'data': member_permissions_snapshot(actor, member_id, library_id, folder_id)}

    @app.get('/api/kh/audit')
    async def audit(request: Request, library_id: str | None = None, limit: int = 100):
        actor = admin(request)
        if library_id:
            acl_scope(actor, library_id, None)
        condition = " AND (json_extract(a.detail,'$.library_id')=? OR (a.object_type='library' AND a.object_id=?))" if library_id else ''
        args = [library_id, library_id] if library_id else []
        records = store.all("SELECT a.*,u.name AS actor_name FROM audit a LEFT JOIN users u ON u.id=a.user_id WHERE a.space='company'" + condition + ' ORDER BY a.created_at DESC LIMIT ?', (*args, min(max(limit, 1), 500)))
        for row in records:
            row['detail'] = json.loads(row['detail'])
        return {'data': records}

    @app.get('/api/kh/models')
    async def models(request: Request):
        admin(request)
        return {'data': [_model_public(r) for r in store.all('SELECT * FROM models ORDER BY created_at,id')]}

    @app.post('/api/kh/models')
    async def create_model(request: Request):
        actor, data = admin(request), await _body(request)
        row = dict(_model_values(store, data), id=uid('model'), version=1, created_at=now(), updated_at=now())
        with admin_tx(request) as actor:
            store.execute('INSERT INTO models(id,name,provider,base_url,model,key_cipher,enabled,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
                          tuple(row[k] for k in ('id', 'name', 'provider', 'base_url', 'model', 'key_cipher', 'enabled', 'version', 'created_at', 'updated_at')))
            _snapshot_save(store, row)
            store.audit(actor, 'model.create', 'model', row['id'], 'company', {'version': 1})
        return {'data': _model_public(row)}

    @app.patch('/api/kh/models/{model_id}')
    async def update_model(model_id: str, request: Request):
        actor, data = admin(request), await _body(request)
        with admin_tx(request) as actor:
            current = store.one('SELECT * FROM models WHERE id=?', (model_id,))
            if not current:
                raise ApiError('UNAVAILABLE')
            if data.get('version') != current['version']:
                raise ApiError('VERSION_CONFLICT', '配置已变更，请刷新后合并修改', 409)
            row = {**current, **_model_values(store, data, current), 'version': current['version'] + 1, 'test_json': None, 'updated_at': now()}
            if not row['enabled'] and store.one('SELECT purpose FROM model_bindings WHERE model_id=?', (model_id,)):
                raise ApiError('MODEL_IN_USE', '模型仍有用途绑定，请先调整或清除用途绑定再停用', 409)
            store.execute('UPDATE models SET name=?,provider=?,base_url=?,model=?,key_cipher=?,enabled=?,version=?,test_json=NULL,updated_at=? WHERE id=?',
                          tuple(row[k] for k in ('name', 'provider', 'base_url', 'model', 'key_cipher', 'enabled', 'version', 'updated_at', 'id')))
            _snapshot_save(store, row)
            store.audit(actor, 'model.update', 'model', model_id, 'company', {'version': row['version'], 'enabled': bool(row['enabled'])})
        return {'data': _model_public(row)}

    @app.post('/api/kh/models/test')
    async def test_model(request: Request):
        from .llm import ModelGateway
        from .secrets import decrypt_key
        actor, data = admin(request), await _body(request)
        actor = admin(request)
        current = store.one('SELECT * FROM models WHERE id=?', (data['id'],)) if isinstance(data.get('id'), str) else None
        if data.get('id') and not current:
            raise ApiError('UNAVAILABLE')
        if current and 'version' in data and data['version'] != current['version']:
            raise ApiError('VERSION_CONFLICT', '配置已变更，请刷新后再测试', 409)
        values = _model_values(store, data, current)
        if not values['key_cipher']:
            raise ApiError('MODEL_KEY_REQUIRED', '请填写 API Key', 422)
        unchanged = current is not None and all(values[k] == current[k] for k in values)
        snapshot = {'id': current['id'] if current else None, 'version': current['version'] if unchanged else None,
                    'base_url': values['base_url'], 'model': values['model'], 'api_key': decrypt_key(store, values['key_cipher'])}
        # Drafts never write configuration, bindings or test results to the saved model.
        started = time.monotonic()
        try:
            await ModelGateway(store).complete(actor, 'test', [{'role': 'user', 'content': 'Reply with OK.'}], snapshot=snapshot)
            result = {'ok': True, 'message': '连接成功', 'tested_at': now(), 'version': snapshot['version'], 'draft': not unchanged}
        except Exception:
            result = {'ok': False, 'message': '连接失败，请检查地址、模型、密钥及网络', 'tested_at': now(), 'version': snapshot['version'], 'draft': not unchanged}
        result['duration_ms'] = round((time.monotonic() - started) * 1000)
        store.require_admin(get_user(request))
        with admin_tx(request) as actor:
            if unchanged:
                store.execute('UPDATE models SET test_json=? WHERE id=? AND version=?', (json.dumps(result, ensure_ascii=False), current['id'], current['version']))
            store.audit(actor, 'model.test', 'model', current['id'] if current else 'draft', 'company', {'ok': result['ok'], 'version': snapshot['version'], 'draft': not unchanged})
        return {'data': result}

    @app.get('/api/kh/model-bindings')
    async def model_bindings(request: Request):
        admin(request)
        return {'data': {'bindings': {r['purpose']: r['model_id'] for r in store.all('SELECT * FROM model_bindings')}, 'purposes': list(PURPOSES)}}

    @app.put('/api/kh/model-bindings')
    async def update_bindings(request: Request):
        actor, data = admin(request), await _body(request)
        bindings = data.get('bindings')
        if not isinstance(bindings, dict) or any(p not in PURPOSES for p in bindings):
            raise ApiError('INVALID_BINDINGS', '用途不受支持；Embedding 和 Rerank 需专用兼容配置', 422)
        with admin_tx(request) as actor:
            for purpose, model_id in bindings.items():
                if model_id is None or model_id == '':
                    store.execute('DELETE FROM model_bindings WHERE purpose=?', (purpose,))
                    continue
                if not isinstance(model_id, str):
                    raise ApiError('INVALID_BINDINGS', '模型标识不正确', 422)
                row = store.one('SELECT * FROM models WHERE id=?', (model_id,))
                if not row or not row['enabled'] or not row['key_cipher']:
                    raise ApiError('MODEL_UNAVAILABLE', '所选模型未启用或未配置密钥', 422)
                store.execute('INSERT INTO model_bindings VALUES(?,?) ON CONFLICT(purpose) DO UPDATE SET model_id=excluded.model_id', (purpose, model_id))
            store.audit(actor, 'model.bindings', 'system', 'model-bindings', 'company', {'purposes': sorted(bindings)})
        return {'data': {'bindings': {r['purpose']: r['model_id'] for r in store.all('SELECT * FROM model_bindings')}, 'purposes': list(PURPOSES)}}

    @app.get('/api/kh/usage')
    async def usage(request: Request, start: str | None = None, end: str | None = None, tz_offset: int = 0, user_id: str | None = None):
        if not -840 <= tz_offset <= 840:
            raise ApiError('INVALID_TIMEZONE', '时区偏移无效', 422)
        user = get_user(request)
        company = user['role'] == 'admin' and user['active']
        conditions, args = [], []
        if user_id and not company and user_id != user['id']:
            raise ApiError('FORBIDDEN', '只能查看本人用量', 403)
        if user_id and company and not store.one('SELECT id FROM users WHERE id=?', (user_id,)):
            raise ApiError('NOT_FOUND', '成员不存在', 404)
        if user_id or not company:
            conditions.append('user_id=?')
            args.append(user_id or user['id'])
        from datetime import datetime, timezone
        boundaries = {}
        for field, value, op in (('start', start, '>='), ('end', end, '<')):
            if value:
                try:
                    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=timezone.utc)
                    value = dt.astimezone(timezone.utc).isoformat()
                except ValueError:
                    raise ApiError('INVALID_DATE', f'{field} 需为 ISO 时间', 422)
                conditions.append(f'created_at{op}?')
                args.append(value)
                boundaries[field] = value
        if boundaries.get('start') and boundaries.get('end') and boundaries['start'] >= boundaries['end']:
            raise ApiError('INVALID_DATE_RANGE', '结束时间必须晚于开始时间', 422)
        where = ' WHERE ' + ' AND '.join(conditions) if conditions else ''
        aggregate = 'COUNT(*) AS calls,SUM(input_tokens) AS input_tokens,SUM(output_tokens) AS output_tokens,SUM(total_tokens) AS total_tokens,SUM(CASE WHEN total_tokens IS NULL THEN 1 ELSE 0 END) AS unknown_calls'
        with store.tx():
            # One snapshot keeps totals and distributions consistent during live calls.
            current = get_user(request)
            if company and (current['role'] != 'admin' or not current['active']):
                raise ApiError('FORBIDDEN', '公司统计权限已变更，请刷新', 403)
            totals = store.one(f'SELECT {aggregate} FROM usage{where}', args)
            distribution = store.all(f'SELECT model,{aggregate} FROM usage{where} GROUP BY model ORDER BY calls DESC', args)
            statuses = store.all(f'SELECT status,COUNT(*) AS calls FROM usage{where} GROUP BY status', args)
            purposes = store.all(f'SELECT purpose,{aggregate} FROM usage{where} GROUP BY purpose ORDER BY calls DESC', args)
            # SQLite parses stored ISO timestamps before shifting into the viewer's day.
            day_expr = 'date(created_at, ?)'
            daily = store.all(f'SELECT {day_expr} AS day,{aggregate} FROM usage{where} GROUP BY day ORDER BY day',
                              [f'{tz_offset:+d} minutes', *args])
            daily_models = store.all(f'SELECT {day_expr} AS day,model,{aggregate} FROM usage{where} GROUP BY day,model ORDER BY day,model',
                                     [f'{tz_offset:+d} minutes', *args])
            # Aggregate in SQL; never send raw call records or member secrets to the browser.
            members = store.all('SELECT id,name,username,active FROM users ORDER BY name,id') if company else []
            employees = []
            if company:
                by_user = {row['user_id']: row for row in store.all(
                    f'SELECT user_id,{aggregate} FROM usage{where} GROUP BY user_id', args)}
                empty = dict(calls=0, input_tokens=0, output_tokens=0, total_tokens=0, unknown_calls=0)
                employees = [{**person, **by_user.get(person['id'], empty)} for person in members
                             if not user_id or person['id'] == user_id]
        if not totals['calls']:
            totals = {k: 0 for k in totals}
        return {'data': {**totals, 'scope': 'company' if company else 'own', 'models': distribution, 'statuses': statuses,'purposes':purposes,
                         'updated_at': now(), 'start': start, 'end': end, 'persistent': True,
                         'daily': daily, 'daily_models': daily_models, 'tz_offset': tz_offset,
                         'members': members, 'employees': employees, 'selected_user_id': user_id or (None if company else user['id']),
                         'token_basis': '供应商返回；未知用量保留未知，总量采用供应商口径，不额外重复累加推理分项'}}

    @app.get('/api/kh/system')
    async def system(request: Request):
        user = get_user(request)
        available = store.one('SELECT COUNT(*) AS n FROM models WHERE enabled=1 AND key_cipher!=?', ('',))['n']
        qa = store.one('''SELECT COUNT(*) AS n FROM model_bindings b JOIN models m ON m.id=b.model_id
                          WHERE b.purpose='qa' AND m.enabled=1 AND m.key_cipher!=?''', ('',))['n']
        data = {'name': 'Knowhub', 'authenticated': True, 'model_available': bool(available), 'qa_model_available': bool(qa), 'account_active': bool(user['active'])}
        if user['role'] == 'admin' and user['active']:
            data['runtime_logs_available'] = True
            data['database_engine'] = getattr(store.db, 'engine', 'sqlite')
            data['database_server_version'] = (store.one('SHOW server_version')['server_version']
                if data['database_engine'] == 'postgresql' else sqlite3.sqlite_version)
            data.update({'schema_version': store.one('SELECT MAX(version) AS version FROM schema_versions')['version'], 'member_count': store.one('SELECT COUNT(*) AS n FROM users')['n'], 'model_count': store.one('SELECT COUNT(*) AS n FROM models')['n']})
        return {'data': data}
