"""Atomic original-preserving cross-library moves with audience-change previews."""
import hashlib
import json

from fastapi import Request

from .identity import get_user
from .store import ApiError, now, uid


def register(app, content):
    store = content.store
    store.execute('CREATE TABLE IF NOT EXISTS kh_move_previews(id TEXT PRIMARY KEY,user_id TEXT,payload TEXT,created_at TEXT)')

    def snapshot(user, source_id, value):
        source = content.source(user, source_id, 'edit')
        store.authorize(user, source['library_id'], 'delete', source['folder_id'])
        target, folder = value.get('library_id'), value.get('folder_id')
        if not isinstance(target, str):
            raise ApiError('INVALID_TARGET', '请选择目标知识库', 422)
        store.authorize(user, target, 'upload', folder)
        if store.one("SELECT id FROM kh_jobs WHERE source_id=? AND status IN ('queued','running','source_ready','wiki_running')", (source_id,)):
            raise ApiError('SOURCE_BUSY', '请等待文件处理结束后再移动', 409)
        actors = store.all('SELECT id,role,active,department_id FROM users')
        actors += [{'id': '__future__:' + str(d['id']), 'role': 'member', 'active': 1, 'department_id': d['id']}
                   for d in [{'id': None}] + store.all('SELECT id FROM departments')]
        permissions, expanded = [], False
        for actor in actors:
            old = store.permissions(actor, source['library_id'], source['folder_id'])
            new = store.permissions(actor, target, folder)
            permissions.append([actor['id'], old, new])
            expanded |= any(new[k] and not old[k] for k in ('read', 'upload', 'edit'))
        identity = {'source': source['id'], 'version': source['current_version'], 'candidate': source['candidate_version'],
                    'old_library': source['library_id'], 'old_folder': source['folder_id'], 'updated_at': source['updated_at'],
                    'library_id': target, 'folder_id': folder, 'permissions': permissions}
        fingerprint = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
        return source, identity, fingerprint, expanded

    @app.post('/api/kh/sources/{source_id}/move-preview')
    async def preview(source_id: str, request: Request):
        from .content import json_body
        value, user = await json_body(request), get_user(request)
        with store.tx() as db:
            source, identity, fingerprint, expanded = snapshot(user, source_id, value)
            token = uid('move')
            db.execute('INSERT INTO kh_move_previews VALUES(?,?,?,?)',
                       (token, user['id'], json.dumps({'fingerprint': fingerprint, 'target': value}), now()))
        return {'data': {'preview_token': token, 'source_id': source_id, 'version_id': source['current_version'],
                         'library_id': identity['library_id'], 'folder_id': identity['folder_id'],
                         'audience_expands': expanded, 'confirmation_required': expanded}}

    @app.post('/api/kh/sources/{source_id}/move')
    async def move(source_id: str, request: Request):
        from .content import json_body
        value, user = await json_body(request), get_user(request)
        with store.tx() as db:
            row = store.one('SELECT * FROM kh_move_previews WHERE id=? AND user_id=?', (value.get('preview_token'), user['id']))
            if not row:
                raise ApiError('MOVE_PREVIEW_REQUIRED', '请先预览移动目标及权限变化', 409)
            prior = json.loads(row['payload'])
            source, identity, fingerprint, expanded = snapshot(user, source_id, prior['target'])
            from datetime import datetime, timezone
            if fingerprint != prior['fingerprint'] or (datetime.now(timezone.utc) - datetime.fromisoformat(row['created_at'])).total_seconds() > 600:
                raise ApiError('MOVE_PREVIEW_STALE', '文件或权限已变化，请重新预览', 409)
            if expanded and value.get('confirm_audience_expansion') is not True:
                raise ApiError('ACL_EXPANSION', '目标库会扩大文件访问范围，请明确确认', 409)
            db.execute('UPDATE kh_sources SET library_id=?,folder_id=?,updated_at=? WHERE id=?',
                       (identity['library_id'], identity['folder_id'], now(), source_id))
            if not content.raw:
                db.execute('UPDATE kh_pages SET library_id=?,folder_id=?,updated_at=? WHERE source_id=?',
                           (identity['library_id'], identity['folder_id'], now(), source_id))
            db.execute('DELETE FROM kh_move_previews WHERE id=?', (row['id'],))
            content.publish(db,source_id,source['current_version'])
            content._audit(user, 'source.move', source)
        return {'data': content.serialize_source(user, content.source(user, source_id))}
