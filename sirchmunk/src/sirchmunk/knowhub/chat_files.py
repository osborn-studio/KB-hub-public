"""Durable chat attachments and backend-only upload/scope APIs."""
from __future__ import annotations

import asyncio
import json
import os

from fastapi import Request

from .identity import get_user
from .store import ApiError, now, uid


class ChatFiles:
    def __init__(self, chat):
        self.chat, self.store, self.content = chat, chat.store, chat.content
        with self.store.lock:
            self.store.db.executescript('''
            CREATE TABLE IF NOT EXISTS kh_chat_upload_libraries(user_id TEXT PRIMARY KEY,library_id TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS kh_chat_attachments(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL,
                source_id TEXT NOT NULL,version_id TEXT NOT NULL,user_id TEXT NOT NULL,created_at TEXT NOT NULL,
                UNIQUE(conversation_id,source_id,version_id));
            CREATE TABLE IF NOT EXISTS kh_pending_turns(message_id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL,
                user_id TEXT NOT NULL,question TEXT NOT NULL,scope_json TEXT NOT NULL,versions_json TEXT NOT NULL,
                status TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
            ''')

    def upload_library(self, user):
        with self.store.tx() as db:
            row = self.store.one('SELECT library_id FROM kh_chat_upload_libraries WHERE user_id=?', (user['id'],))
            if row:
                library = self.store.one("""SELECT * FROM libraries WHERE id=? AND owner_id=? AND space='personal'
                    AND NOT EXISTS (SELECT 1 FROM library_tombstones WHERE library_id=libraries.id)""",
                    (row['library_id'], user['id']))
                if library:
                    return library['id']
            library_id = uid('lib')
            db.execute('INSERT INTO libraries VALUES(?,?,?,?,?,?,?,?)',
                       (library_id, '对话上传资料', '', 'personal', user['id'], 0, now(), now()))
            db.execute('INSERT OR REPLACE INTO kh_chat_upload_libraries VALUES(?,?)', (user['id'], library_id))
            return library_id

    def prepare(self, user, conversation, value):
        base = json.loads(conversation['scope_json'])
        rows = self.store.all('SELECT * FROM kh_chat_attachments WHERE conversation_id=? ORDER BY created_at,id', (conversation['id'],))
        if 'attachment_ids' in value:
            ids = value['attachment_ids']
            if not isinstance(ids, list) or len(ids) > 100 or any(not isinstance(x, str) for x in ids):
                raise ApiError('INVALID_ATTACHMENTS', '附件列表无效', 422)
            by_id = {row['id']: row for row in rows}
            if any(i not in by_id for i in ids):
                raise ApiError('UNAVAILABLE')
            rows = [by_id[i] for i in dict.fromkeys(ids)]
        versions = []
        libraries, sources = [], []
        for row in rows:
            source = self.content.source(user, row['source_id'])
            version = self.store.one('SELECT id FROM kh_versions WHERE id=? AND source_id=?', (row['version_id'], source['id']))
            if not version:
                raise ApiError('ATTACHMENT_UNAVAILABLE', '附件版本已不可用', 409)
            versions.append({'source_id': source['id'], 'version_id': row['version_id'], 'allow_partial': value.get('allow_partial') is True})
            libraries.append(source['library_id'])
            sources.append(source['id'])
        if rows:
            combine = value.get('combine_library') is True
            original = []
            if combine:
                for source in self.content.visible_source_rows(user,library_ids=base['library_ids']):
                    chain=self.store.folder_chain(source['library_id'],source['folder_id'])
                    if not (base['source_ids'] or base['folder_ids']) or source['id'] in base['source_ids'] or set(chain).intersection(base['folder_ids']):
                        original.append(source['id'])
            # Exact union; adding the personal upload library never includes its other files.
            base = {'library_ids': list(dict.fromkeys((base['library_ids'] if combine else []) + libraries)),
                    'source_ids': list(dict.fromkeys(original + sources)), 'folder_ids': []}
        elif base['source_ids'] and not base['folder_ids']:
            for sid in base['source_ids']:
                source = self.content.source(user, sid)
                expected = source['candidate_version'] or source['current_version']
                if expected:
                    versions.append({'source_id': sid, 'version_id': expected, 'allow_partial': value.get('allow_partial') is True})
        self.chat.scope(user, base)
        return {**conversation, 'scope_json': json.dumps(base)}, versions

    async def wait(self, user, versions, queue, stop):
        from .chat import event
        if not versions:
            return
        deadline = asyncio.get_running_loop().time() + float(os.getenv('KNOWHUB_ATTACHMENT_WAIT_TIMEOUT', '300'))
        notified = False
        while True:
            pending = []
            actor = self.store.current_user(user)
            if not actor.get('active'):
                raise ApiError('SOURCE_UNAVAILABLE', '账号已停用，附件等待已停止', 403)
            for dep in versions:
                source = self.content.source(actor, dep['source_id'])
                expected = dep['version_id']
                if (source['candidate_version'] or source['current_version']) != expected:
                    raise ApiError('SOURCE_UNAVAILABLE', '附件已更新，请重新选择准确版本', 409)
                job = self.store.one('SELECT * FROM kh_jobs WHERE source_id=? AND version_id=? ORDER BY created_at DESC LIMIT 1', (source['id'], expected))
                try:
                    stages = json.loads(job['stages_json']) if job else []
                    source_stages={s['name']:s['status'] for s in stages if s['name'] in ('parse','source_index')}
                except (ValueError,TypeError,KeyError):
                    raise ApiError('ATTACHMENT_STATE_INVALID','附件处理状态异常，请重试',409)
                if any(status == 'failed' for status in source_stages.values()):
                    raise ApiError('ATTACHMENT_PARSE_FAILED', '指定附件正文处理失败，请重试或移除失败附件', 422)
                if source['current_version'] != expected or job and any(source_stages.get(s)!='success' for s in ('parse','source_index')):
                    pending.append(source['id'])
                else:
                    version = self.store.one('SELECT warnings_json FROM kh_versions WHERE id=?', (expected,))
                    partial = [s for s in json.loads(version['warnings_json']) if s.startswith(('OCR_', 'IMAGE_UNREADABLE'))]
                    if partial and not dep.get('allow_partial'):
                        raise ApiError('ATTACHMENT_PARTIAL', '附件有图片尚未识别，重试识别或明确允许使用已识别部分', 422)
            if not pending:
                return
            if stop.is_set():
                raise asyncio.CancelledError()
            if asyncio.get_running_loop().time() >= deadline:
                raise ApiError('ATTACHMENT_WAIT_TIMEOUT', '附件仍在处理中，原件与问题已保存，请稍后重试', 504)
            if not notified:
                await queue.put(event('status', {'message': '附件已保存，正在等待本轮版本的正文识别完成…'}))
                notified = True
            await asyncio.sleep(.2)

    async def resume(self):
        """Resume durable waits after restart; no duplicate user messages."""
        for turn in self.store.all("SELECT * FROM kh_pending_turns WHERE status IN ('waiting','running') ORDER BY created_at"):
            user = self.store.one('SELECT * FROM users WHERE id=?', (turn['user_id'],))
            conversation = self.store.one('SELECT * FROM kh_conversations WHERE id=?', (turn['conversation_id'],))
            if not user or not conversation:
                self.store.execute("UPDATE kh_pending_turns SET status='cancelled',updated_at=? WHERE message_id=?", (now(), turn['message_id']))
                continue
            if conversation['id'] in self.chat.running:
                continue
            conversation['scope_json'] = turn['scope_json']
            class Sink:
                async def put(self,item): pass
                def put_nowait(self,item): pass
            queue, stop = Sink(), asyncio.Event()
            self.store.execute("UPDATE kh_messages SET status='running' WHERE id=?", (turn['message_id'],))
            task = asyncio.create_task(self.chat.answer(user, conversation, turn['question'], queue, stop,
                turn['message_id'], attachment_versions=json.loads(turn['versions_json'])))
            self.chat.running[conversation['id']] = {'task': task, 'stop': stop}


def register(app, chat):
    service = ChatFiles(chat)
    chat.files = service
    store = chat.store

    @app.get('/api/kh/file-capabilities')
    async def file_capabilities(request: Request):
        get_user(request)
        from .ocr_config import configured_ocr
        from sirchmunk.utils.file_formats import capabilities
        return {'data': capabilities(ocr_ready=configured_ocr(store) is not None)}

    @app.post('/api/kh/chat/uploads')
    async def upload(request: Request):
        user = store.current_user(get_user(request))
        if not user.get('active'):
            raise ApiError('FORBIDDEN', '账号已停用', 403)
        form = await request.form()
        items = [item for _, item in form.multi_items() if hasattr(item, 'filename')]
        if not items or len(items) > 20:
            raise ApiError('INVALID_FILES', '请上传1至20个文件', 422)
        library_id = service.upload_library(user)
        cid = form.get('conversation_id')
        if cid:
            conversation = chat.conversation(user, cid)
        else:
            cid = uid('conv')
            scope = {'library_ids': [library_id], 'source_ids': [], 'folder_ids': []}
            store.execute('INSERT INTO kh_conversations VALUES(?,?,?,?,?,?)', (cid,user['id'],'新对话',json.dumps(scope),now(),now()))
            conversation = chat.conversation(user, cid)
        results = []
        for index, item in enumerate(items):
            try:
                key = form.get('idempotency_key')
                source = chat.content.upload(user, library_id, item.filename, await item.read(500 * 1024 * 1024 + 1),
                                             key=(str(key) + ':' + str(index)) if key else None)
                version = source['candidate_version'] or source['current_version']
                prior = store.one('SELECT id FROM kh_chat_attachments WHERE conversation_id=? AND source_id=? AND version_id=?', (cid,source['id'],version))
                aid = prior['id'] if prior else uid('att')
                store.execute('INSERT OR IGNORE INTO kh_chat_attachments VALUES(?,?,?,?,?,?)', (aid,cid,source['id'],version,user['id'],now()))
                results.append({'source': source, 'attachment_id': aid, 'version_id': version, 'status': 'saved'})
            except ApiError as exc:
                results.append({'filename': item.filename, 'status': 'failed', 'error': {'code': exc.code, 'message': exc.message}})
        return {'data': {'conversation_id': cid, 'files': results}}

    @app.get('/api/kh/conversations/{conversation_id}/attachments')
    async def attachments(conversation_id: str, request: Request):
        user = get_user(request)
        chat.conversation(user, conversation_id)
        result = []
        for row in store.all('SELECT * FROM kh_chat_attachments WHERE conversation_id=?', (conversation_id,)):
            try:
                result.append({**row, 'source': chat.content.serialize_source(user, chat.content.source(user,row['source_id']))})
            except ApiError:
                result.append({'id': row['id'], 'status': 'unavailable'})
        return {'data': result}

    @app.delete('/api/kh/conversations/{conversation_id}/attachments/{attachment_id}')
    async def remove(conversation_id: str, attachment_id: str, request: Request):
        chat.conversation(get_user(request), conversation_id)
        store.execute('DELETE FROM kh_chat_attachments WHERE id=? AND conversation_id=?', (attachment_id,conversation_id))
        return {'data': {'removed': True}}

    @app.patch('/api/kh/conversations/{conversation_id}/scope')
    async def change_scope(conversation_id: str, request: Request):
        user = get_user(request)
        chat.conversation(user, conversation_id)
        try:
            value = await request.json()
        except (ValueError,UnicodeDecodeError):
            raise ApiError('INVALID_INPUT','请求内容格式不正确',422)
        scope = chat.scope(user, value)
        if conversation_id in chat.running:
            raise ApiError('CONVERSATION_BUSY', '请先停止当前回答再调整范围', 409)
        store.execute('UPDATE kh_conversations SET scope_json=?,updated_at=? WHERE id=?', (json.dumps(scope),now(),conversation_id))
        return {'data': chat.serialized(user,chat.conversation(user,conversation_id),True)}

    return service
