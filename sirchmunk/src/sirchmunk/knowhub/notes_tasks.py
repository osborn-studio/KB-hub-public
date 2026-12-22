"""Versioned Markdown notes and task records with live library/folder ACLs.

Markdown blobs are immutable authoritative note versions. Task JSON is authoritative;
its per-record Markdown projection is committed atomically to the existing evidence
index. No model or external side effect is required to save a note or a task.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime, timezone
import hashlib
import io
import json
from pathlib import Path
import re

from fastapi import Request
from fastapi.responses import FileResponse

from .content import json_body, name_value, packed, parse_original
from .store import ApiError, now, uid

STATUSES = ('todo', 'doing', 'done', 'cancelled')
PRIORITIES = ('high', 'medium', 'low')
QUADRANTS = ('important_urgent', 'important', 'urgent', 'neither')
LEGACY_QUADRANTS = {'high': 'important_urgent', 'medium': 'important', 'low': 'neither'}
FIELD_TYPES = ('text', 'number', 'date', 'select', 'checkbox')
MAX_MARKDOWN_BYTES = 10 * 1024 * 1024
MAX_ASSET_BYTES = 20 * 1024 * 1024


def invalid(message='请求字段无效'):
    raise ApiError('INVALID_INPUT', message, 422)


def revision(value, expected):
    if isinstance(value, bool) or not isinstance(value, int):
        invalid('必须提供整数 revision')
    if value != expected:
        raise ApiError('REVISION_CONFLICT', '内容已更新，请保留草稿并重新加载后合并', 409)


def text(value):
    if not isinstance(value, str):
        invalid('正文必须为字符串')
    if len(value.encode('utf-8')) > MAX_MARKDOWN_BYTES:
        invalid('正文超过大小限制')
    return value


def date_value(value):
    if value is not None:
        if not isinstance(value, str):
            invalid('日期格式无效')
        try:
            datetime.fromisoformat(value.replace('Z', '+00:00'))
        except ValueError:
            invalid('日期格式无效')
    return value


class NotesTasksService:
    def __init__(self, store, content):
        self.store, self.content = store, content
        (store.root / 'note-assets').mkdir(exist_ok=True)
        with store.lock:
            store.db.executescript('''
            CREATE TABLE IF NOT EXISTS kh_notes(id TEXT PRIMARY KEY,library_id TEXT NOT NULL,folder_id TEXT,
              title TEXT NOT NULL,revision INTEGER NOT NULL,source_id TEXT NOT NULL,source_version_id TEXT NOT NULL,
              deleted INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS kh_task_tables(id TEXT PRIMARY KEY,library_id TEXT NOT NULL,folder_id TEXT,
              title TEXT NOT NULL,fields_json TEXT NOT NULL,revision INTEGER NOT NULL,updated_at TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS kh_tasks(id TEXT PRIMARY KEY,table_id TEXT NOT NULL,library_id TEXT NOT NULL,
              folder_id TEXT,title TEXT NOT NULL,description TEXT NOT NULL,status TEXT NOT NULL,due_at TEXT,
              assignee_bot_id TEXT,linked_note_ids_json TEXT NOT NULL,custom_values_json TEXT NOT NULL,
              revision INTEGER NOT NULL,source_id TEXT NOT NULL,source_version_id TEXT NOT NULL,
              deleted INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);
            CREATE INDEX IF NOT EXISTS kh_tasks_table ON kh_tasks(table_id,deleted);
            CREATE TABLE IF NOT EXISTS kh_note_assets(id TEXT PRIMARY KEY,note_id TEXT NOT NULL,name TEXT NOT NULL,
              blob TEXT NOT NULL,mime TEXT NOT NULL,created_at TEXT NOT NULL);
            ''')
            # Priority is an additive field used by the Chen-style task board.
            # Existing task rows remain valid and default to medium priority.
            columns = {row['name'] for row in store.db.execute('PRAGMA table_info(kh_tasks)')}
            if 'priority' not in columns:
                store.db.execute("ALTER TABLE kh_tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium'")
                store.db.commit()
            if 'quadrant' not in columns:
                store.db.execute('ALTER TABLE kh_tasks ADD COLUMN quadrant TEXT')
                store.db.commit()
            if 'start_at' not in columns:
                store.db.execute('ALTER TABLE kh_tasks ADD COLUMN start_at TEXT')
                store.db.commit()

    def actor(self, user):
        actor = self.store.current_user(user)
        if not actor.get('active'):
            raise ApiError('AUTH_REQUIRED', '账号已停用', 401)
        return actor

    def _row(self, user, table, object_id, action='read'):
        actor = self.actor(user)
        row = self.store.one(f'SELECT * FROM {table} WHERE id=?', (object_id,))
        if not row or row.get('deleted'):
            raise ApiError('UNAVAILABLE')
        row['permissions'] = self.store.authorize(actor, row['library_id'], action, row['folder_id'])
        # Source deletion through the existing source endpoint must also hide its record.
        if row.get('source_id'):
            self.content.source(actor, row['source_id'])
        return row

    def _note(self, row, version=None):
        result = {k:v for k,v in row.items() if k!='deleted'}
        if version is None:
            version = self.store.one('SELECT blob FROM kh_versions WHERE id=?', (row['source_version_id'],))
        result['markdown'] = (self.store.root / version['blob']).read_text(encoding='utf-8')
        result['index_status'] = 'ready'
        return result

    def _table(self, row):
        return {**{k:v for k,v in row.items() if k!='fields_json'}, 'fields':json.loads(row['fields_json'])}

    def _task(self, row):
        return {**{k:v for k,v in row.items() if k not in ('deleted','linked_note_ids_json','custom_values_json')},
                'quadrant': row.get('quadrant') or LEGACY_QUADRANTS[row.get('priority', 'medium')],
                'linked_note_ids':json.loads(row['linked_note_ids_json']), 'custom_values':json.loads(row['custom_values_json'])}

    def get_note(self, user, note_id):
        return self._note(self._row(user, 'kh_notes', note_id))

    def get_table(self, user, table_id, action='read'):
        return self._table(self._row(user, 'kh_task_tables', table_id, action))

    def get_task(self, user, task_id):
        return self._task(self._row(user, 'kh_tasks', task_id))

    def _list(self, user, table, library_id, serializer):
        actor = self.actor(user)
        # Folder-granted users can list only the rows they can currently read.
        self.store.permissions(actor, library_id)
        result = []
        for row in self.store.all(f'SELECT id FROM {table} WHERE library_id=? ORDER BY updated_at DESC',(library_id,)):
            try:
                result.append(serializer(self._row(actor, table, row['id'])))
            except ApiError as exc:
                if exc.code != 'UNAVAILABLE':
                    raise
        return result

    def list_notes(self, user, library_id):
        # Resolve live ACLs once per distinct scope within this list only. Check
        # both the note and its source, which can have different folder scopes.
        with self.store.lock:
            actor = self.actor(user)
            permissions = {}
            def allowed(library, folder):
                key = (library, folder)
                if key not in permissions:
                    permissions[key] = self.store.permissions(actor, library, folder)
                return permissions[key]
            allowed(library_id, None)
            rows = self.store.all('''SELECT n.*, v.blob AS version_blob,
                s.library_id AS source_library, s.folder_id AS source_folder
                FROM kh_notes n JOIN kh_sources s ON s.id=n.source_id
                LEFT JOIN kh_versions v ON v.id=n.source_version_id
                WHERE n.library_id=? AND n.deleted=0 AND s.deleted=0
                ORDER BY n.updated_at DESC''', (library_id,))
            result = []
            for row in rows:
                blob = row.pop('version_blob')
                source_scope = (row.pop('source_library'), row.pop('source_folder'))
                row['permissions'] = allowed(row['library_id'], row['folder_id'])
                if row['permissions']['read'] and allowed(*source_scope)['read']:
                    result.append(self._note(row, {'blob': blob}))
            return result

    def list_tables(self, user, library_id):
        return self._list(user, 'kh_task_tables', library_id, self._table)

    def _project(self, db, user, row, markdown, kind):
        """Commit immutable raw bytes, version and evidence under the caller's tx.

        Atomic DB publication means a failed parse never replaces the current
        version. Orphan immutable blobs from a rolled-back transaction are safe.
        """
        source_id = row.get('source_id') or uid('s')
        version_id, stamp = uid('v'), now()
        filename = f"{row['id']}.md"
        relative = f'originals/{version_id}.md'
        data = markdown.encode('utf-8')
        path = self.store.root / relative
        with path.open('xb') as stream:
            stream.write(data)
        blocks, warnings = parse_original(path, version_id, filename) if markdown.strip() else ([], [])
        source = self.store.one('SELECT * FROM kh_sources WHERE id=?', (source_id,))
        if source:
            ordinal = self.store.one('SELECT MAX(ordinal) AS n FROM kh_versions WHERE source_id=?',(source_id,))['n'] + 1
            db.execute("UPDATE kh_versions SET status='historical' WHERE source_id=? AND status='current'",(source_id,))
            db.execute('UPDATE kh_sources SET current_version=?,candidate_version=NULL,name=?,folder_id=?,size=?,updated_at=? WHERE id=?',
                       (version_id,row['title'],row.get('folder_id'),len(data),stamp,source_id))
            if not self.content.raw:
                db.execute('UPDATE kh_pages SET title=?,folder_id=?,revision=?,updated_at=? WHERE id=?',
                           (row['title'],row.get('folder_id'),row['revision'],stamp,source['page_id']))
        else:
            ordinal, page_id = 1, '' if self.content.raw else uid('p')
            db.execute('''INSERT INTO kh_sources(id,library_id,folder_id,name,mime,size,owner_id,current_version,page_id,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)''',(source_id,row['library_id'],row.get('folder_id'),row['title'],'text/markdown',len(data),user['id'],version_id,page_id,stamp,stamp))
            if not self.content.raw:
                db.execute('''INSERT INTO kh_pages(id,library_id,folder_id,source_id,kind,title,author_id,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?)''',(page_id,row['library_id'],row.get('folder_id'),source_id,kind,row['title'],user['id'],stamp,stamp))
        db.execute('''INSERT INTO kh_versions(id,source_id,ordinal,hash,blob,filename,size,status,warnings_json,created_at)
            VALUES(?,?,?,?,?,?,?,?,?,?)''',(version_id,source_id,ordinal,hashlib.sha256(data).hexdigest(),relative,filename,len(data),'current',packed(warnings),stamp))
        for index, block in enumerate(blocks):
            db.execute('INSERT INTO kh_blocks VALUES(?,?,?,?,?,?)',(block['id'],source_id,version_id,block['text'],packed(block['locator']),index))
        if self.content.raw and not source:
            db.execute('INSERT INTO kh_source_origins(source_id,kind,entity_id) VALUES(?,?,?)',(source_id,kind,row['id']))
        self.content.publish(db,source_id,version_id)
        return source_id, version_id

    def _guard_move(self, library_id, old_folder, new_folder):
        # Match the existing file-move rule, including future department members.
        actors = self.store.all('SELECT id,role,active,department_id FROM users')
        actors += [{'id':'__future_member__:'+(d['id'] or 'none'),'role':'member',
                    'active':1,'department_id':d['id']}
                   for d in [{'id':None}]+self.store.all('SELECT id FROM departments')]
        for actor in actors:
            old = self.store.permissions(actor,library_id,old_folder)
            new = self.store.permissions(actor,library_id,new_folder)
            if any(new[action] and not old[action] for action in ('read','answer','upload','edit')):
                raise ApiError('ACL_EXPANSION','目标目录权限更宽，请先调整授权再移动',409)

    def create_note(self, user, body):
        actor = self.actor(user)
        row = dict(id=uid('note'),library_id=body.get('library_id'),folder_id=body.get('folder_id'),
                   title=name_value(body.get('title')),revision=1,updated_at=now())
        markdown = text(body.get('markdown',''))
        with self.store.tx() as db:
            self.store.authorize(actor,row['library_id'],'upload',row['folder_id'])
            source_id, version_id = self._project(db,actor,row,markdown,'note')
            db.execute('INSERT INTO kh_notes(id,library_id,folder_id,title,revision,source_id,source_version_id,updated_at) VALUES(?,?,?,?,?,?,?,?)',
                       (row['id'],row['library_id'],row['folder_id'],row['title'],1,source_id,version_id,row['updated_at']))
        return self.get_note(actor,row['id'])

    def copy_note(self, user, note_id, body):
        actor = self.actor(user)
        with self.store.tx() as db:
            original = self._row(actor, 'kh_notes', note_id, 'read')
            revision(body.get('revision'), original['revision'])
            folder = body.get('folder_id', original['folder_id'])
            self.store.authorize(actor, original['library_id'], 'upload', folder)
            self._guard_move(original['library_id'], original['folder_id'], folder)
            title = body.get('title') or original['title']
            if title == original['title']:
                title = title + ' 副本'
            row = dict(id=uid('note'), library_id=original['library_id'], folder_id=folder,
                       title=name_value(title), revision=1, updated_at=now())
            markdown = self._note(original)['markdown']
            # Assets are immutable. Give each copy its own ACL-bound asset rows,
            # so deleting the original note cannot break the copy's images.
            for asset_id in set(re.findall(r'/api/kh/assets/([A-Za-z0-9_-]+)/content', markdown)):
                asset = self.asset(actor, asset_id)
                copied_id = uid('asset')
                db.execute('INSERT INTO kh_note_assets VALUES(?,?,?,?,?,?)',
                           (copied_id, row['id'], asset['name'], asset['blob'], asset['mime'], now()))
                markdown = markdown.replace(f'/api/kh/assets/{asset_id}/content', f'/api/kh/assets/{copied_id}/content')
            source_id, version_id = self._project(db, actor, row, markdown, 'note')
            db.execute('INSERT INTO kh_notes(id,library_id,folder_id,title,revision,source_id,source_version_id,updated_at) VALUES(?,?,?,?,?,?,?,?)',
                       (row['id'], row['library_id'], folder, row['title'], 1, source_id, version_id, row['updated_at']))
        return self.get_note(actor, row['id'])

    def update_note(self, user, note_id, body):
        actor = self.actor(user)
        with self.store.tx() as db:
            row = self._row(actor,'kh_notes',note_id,'edit')
            revision(body.get('revision'),row['revision'])
            if 'tags' in body:
                tags = body['tags']
                if not isinstance(tags, list) or len(tags) > 40 or any(not isinstance(x, str) or len(x) > 80 for x in tags):
                    raise ApiError('INVALID_TAGS', '标签格式无效', 400)
            markdown = text(body['markdown']) if 'markdown' in body else self._note(row)['markdown']
            if 'title' in body:
                row['title'] = name_value(body['title'])
            if 'folder_id' in body:
                self.store.authorize(actor,row['library_id'],'upload',body['folder_id'])
                self._guard_move(row['library_id'],row['folder_id'],body['folder_id'])
                row['folder_id'] = body['folder_id']
            row['revision'] += 1
            source_id, version_id = self._project(db,actor,row,markdown,'note')
            if 'tags' in body:
                db.execute('UPDATE kh_sources SET tags_json=? WHERE id=?', (packed(body['tags']), source_id))
            db.execute('UPDATE kh_notes SET title=?,folder_id=?,revision=?,source_version_id=?,updated_at=? WHERE id=?',
                       (row['title'],row['folder_id'],row['revision'],version_id,now(),note_id))
        return self.get_note(actor,note_id)

    def _delete(self, user, table, object_id, expected):
        with self.store.tx() as db:
            row = self._row(user,table,object_id,'delete')
            revision(expected,row['revision'])
            db.execute(f'UPDATE {table} SET deleted=1,revision=revision+1,updated_at=? WHERE id=?',(now(),object_id))
            db.execute('UPDATE kh_sources SET deleted=1,updated_at=? WHERE id=?',(now(),row['source_id']))
            self.content.publish(db,row['source_id'],None)
            if not self.content.raw:
                db.execute('UPDATE kh_pages SET deleted=1,updated_at=? WHERE source_id=?',(now(),row['source_id']))
        return {'ok':True}

    def delete_note(self, user, note_id, expected):
        return self._delete(user,'kh_notes',note_id,expected)

    def delete_task(self, user, task_id, expected):
        return self._delete(user,'kh_tasks',task_id,expected)

    def _fields(self, value):
        if not isinstance(value,list):
            invalid('fields 必须为数组')
        seen = set()
        for field in value:
            if not isinstance(field,dict) or not isinstance(field.get('id'),str) or not field['id'] or field['id'] in seen:
                invalid('字段 ID 必须唯一')
            seen.add(field['id'])
            name_value(field.get('name'))
            if field.get('type') not in FIELD_TYPES:
                invalid('字段类型无效')
            options = field.get('options',[])
            if not isinstance(options,list) or not all(isinstance(x,str) for x in options) or len(options)!=len(set(options)):
                invalid('选项必须是唯一字符串数组')
        return value

    def create_table(self, user, body):
        actor = self.actor(user)
        table_id = uid('table')
        with self.store.tx() as db:
            self.store.authorize(actor,body.get('library_id'),'upload',body.get('folder_id'))
            db.execute('INSERT INTO kh_task_tables VALUES(?,?,?,?,?,?,?)',
                       (table_id,body.get('library_id'),body.get('folder_id'),name_value(body.get('title')),'[]',1,now()))
        return self.get_table(actor,table_id)

    def update_table(self, user, table_id, body):
        with self.store.tx() as db:
            row = self._row(user,'kh_task_tables',table_id,'edit')
            revision(body.get('revision'),row['revision'])
            fields = self._fields(body.get('fields',json.loads(row['fields_json'])))
            # Refuse schema edits that invalidate existing record values.
            for task in self.store.all('SELECT custom_values_json FROM kh_tasks WHERE table_id=? AND deleted=0',(table_id,)):
                self._custom(fields,json.loads(task['custom_values_json']))
            db.execute('UPDATE kh_task_tables SET title=?,fields_json=?,revision=revision+1,updated_at=? WHERE id=?',
                       (name_value(body.get('title',row['title'])),packed(fields),now(),table_id))
            if fields != json.loads(row['fields_json']):
                # Field labels are part of searchable record text. A schema edit
                # versions each affected projection and invalidates stale editors.
                actor = self.actor(user)
                for record in self.store.all('SELECT * FROM kh_tasks WHERE table_id=? AND deleted=0',(table_id,)):
                    task = self._task(record)
                    task['revision'] += 1
                    task['updated_at'] = now()
                    task['source_id'],task['source_version_id'] = self._project(
                        db,actor,task,self._task_markdown(task,fields),'task')
                    self._write_task(db,task)
        return self.get_table(user,table_id)

    def _custom(self, fields, values):
        if not isinstance(values,dict):
            invalid('自定义值必须是对象')
        definitions = {f['id']:f for f in fields}
        for key,value in values.items():
            if key not in definitions:
                invalid('自定义字段不存在；请先删除记录值再修改字段')
            if value is None:
                continue
            field = definitions[key]
            kind = field['type']
            if kind in ('text','select','date') and not isinstance(value,str):
                invalid('自定义字段类型不匹配')
            if kind == 'number' and (isinstance(value,bool) or not isinstance(value,(int,float))):
                invalid('数字字段类型不匹配')
            if kind == 'checkbox' and not isinstance(value,bool):
                invalid('勾选字段类型不匹配')
            if kind == 'select' and value not in field.get('options',[]):
                invalid('选项不存在')
            if kind == 'date':
                date_value(value)
        # Disallow non-finite numbers and non-JSON values.
        try:
            json.dumps(values,allow_nan=False)
        except (ValueError,TypeError):
            invalid('自定义值必须为有限 JSON 值')
        return values

    def _task_values(self, user, table, body, previous=None):
        previous = previous or {}
        row = {key:body.get(key,previous.get(key,default)) for key,default in (
            ('title',None),('description',''),('status','todo'),('priority','medium'),('start_at',None),('due_at',None),('assignee_bot_id',None),
            ('linked_note_ids',[]),('custom_values',{}))}
        row['title'] = name_value(row['title'])
        text(row['description'])
        if row['status'] not in STATUSES:
            invalid('待办状态无效')
        if row['priority'] not in PRIORITIES:
            invalid('待办优先级无效')
        row['quadrant'] = body.get('quadrant', LEGACY_QUADRANTS[row['priority']] if 'priority' in body else previous.get('quadrant') or LEGACY_QUADRANTS[row['priority']])
        if row['quadrant'] not in QUADRANTS:
            invalid('待办四象限无效')
        if 'quadrant' in body:
            row['priority'] = {'important_urgent':'high', 'important':'medium', 'urgent':'medium', 'neither':'low'}[row['quadrant']]
        date_value(row['due_at'])
        date_value(row['start_at'])
        if row['start_at'] is not None:
            if row['due_at'] is None:
                invalid('设置开始时间后，请同时设置截止时间')
            start = datetime.fromisoformat(row['start_at'].replace('Z', '+00:00'))
            due = datetime.fromisoformat(row['due_at'].replace('Z', '+00:00'))
            if start.tzinfo is None or due.tzinfo is None:
                invalid('开始与截止时间需要包含电脑本地时区')
            if due <= start:
                invalid('截止时间必须晚于开始时间')
            row['start_at'] = start.astimezone(timezone.utc).isoformat()
            row['due_at'] = due.astimezone(timezone.utc).isoformat()
        if row['assignee_bot_id'] is not None and not isinstance(row['assignee_bot_id'],str):
            invalid('Bot ID 无效')
        links = row['linked_note_ids']
        if not isinstance(links,list) or not all(isinstance(x,str) for x in links):
            invalid('关联笔记必须为 ID 数组')
        row['linked_note_ids'] = list(dict.fromkeys(links))
        for note_id in row['linked_note_ids']:
            note = self.get_note(user,note_id)
            if note['library_id'] != table['library_id']:
                invalid('关联笔记须在同一知识库')
        self._custom(table['fields'],row['custom_values'])
        return row

    def _task_markdown(self, row, fields):
        # Only IDs are projected for linked records: titles remain independently ACL protected.
        names = {f['id']:f['name'] for f in fields}
        custom = '\n'.join(f"- {names[k]}: {packed(v)}" for k,v in row['custom_values'].items())
        return (f"# {row['title']}\n\n{row['description']}\n\nStatus: {row['status']}\n"
                f"Priority: {row['priority']}\nQuadrant: {row.get('quadrant') or LEGACY_QUADRANTS[row['priority']]}\nStart: {row.get('start_at') or ''}\nDue: {row['due_at'] or ''}\nBot: {row['assignee_bot_id'] or ''}\n"
                f"Linked notes: {', '.join(row['linked_note_ids'])}\n\n{custom}\n")

    def create_task(self, user, table_id, body, *, on_create=None):
        actor = self.actor(user)
        with self.store.tx() as db:
            table = self.get_table(actor,table_id,'upload')
            values = self._task_values(actor,table,body)
            row = {**values,'id':uid('task'),'table_id':table_id,'library_id':table['library_id'],
                   'folder_id':table['folder_id'],'revision':1,'updated_at':now()}
            row['source_id'],row['source_version_id'] = self._project(db,actor,row,self._task_markdown(row,table['fields']),'task')
            self._write_task(db,row,create=True)
            if on_create:
                on_create(row)
        return self.get_task(actor,row['id'])

    def _write_task(self, db, row, create=False):
        keys = ('id','table_id','library_id','folder_id','title','description','status','priority','quadrant','start_at','due_at','assignee_bot_id',
                'linked_note_ids_json','custom_values_json','revision','source_id','source_version_id','updated_at')
        values = {**row,'linked_note_ids_json':packed(row['linked_note_ids']),'custom_values_json':packed(row['custom_values'])}
        if create:
            db.execute(f"INSERT INTO kh_tasks({','.join(keys)}) VALUES({','.join('?' for k in keys)})",tuple(values[k] for k in keys))
        else:
            db.execute(f"UPDATE kh_tasks SET {','.join(k+'=?' for k in keys[1:])} WHERE id=?",tuple(values[k] for k in keys[1:])+(row['id'],))

    def update_task(self, user, task_id, body):
        actor = self.actor(user)
        with self.store.tx() as db:
            previous = self._task(self._row(actor,'kh_tasks',task_id,'edit'))
            revision(body.get('revision'),previous['revision'])
            table = self.get_table(actor,previous['table_id'])
            row = {**previous,**self._task_values(actor,table,body,previous),'revision':previous['revision']+1,'updated_at':now()}
            row['source_id'],row['source_version_id'] = self._project(db,actor,row,self._task_markdown(row,table['fields']),'task')
            self._write_task(db,row)
        return self.get_task(actor,task_id)

    def list_tasks(self, user, table_id):
        self.get_table(user,table_id)
        result = []
        for row in self.store.all('SELECT id FROM kh_tasks WHERE table_id=? AND deleted=0 ORDER BY updated_at DESC',(table_id,)):
            try:
                result.append(self.get_task(user,row['id']))
            except ApiError as exc:
                if exc.code != 'UNAVAILABLE':
                    raise
        return result

    def summary(self, user, table_id):
        counts = Counter(task['status'] for task in self.list_tasks(user,table_id))
        total = sum(counts.values())
        return {'total':total,**{s:counts[s] for s in STATUSES},'completion_ratio':counts['done']/total if total else 0}

    def backlinks(self, user, note_id):
        target = self.get_note(user,note_id)
        notes = []
        for note in self.list_notes(user,target['library_id']):
            if note['id']==note_id:
                continue
            # Canonical wikilinks use immutable IDs; standard Markdown note URLs also work.
            links = re.findall(r'\[\[([^\]|]+)(?:\|[^\]]*)?\]\]',note['markdown'])
            urls = re.findall(r'\]\(([^\s)]+)',note['markdown'])
            if note_id in links or any(re.search(r'(?:[?&]note=|/notes/|/notes#)'+re.escape(note_id)+r'(?:[&#?]|$)',url) for url in urls):
                notes.append(note)
        tasks = []
        for table in self.list_tables(user,target['library_id']):
            tasks.extend(task for task in self.list_tasks(user,table['id']) if note_id in task['linked_note_ids'])
        return {'notes':notes,'tasks':tasks}

    def add_asset(self, user, note_id, name, data):
        from PIL import Image
        if not data or len(data)>MAX_ASSET_BYTES:
            invalid('图片为空或超过大小限制')
        try:
            with Image.open(io.BytesIO(data)) as image:
                image.verify()
                kind = image.format
        except Exception as exc:
            raise ApiError('INVALID_IMAGE','图片内容无效',422) from exc
        mime = {'PNG':'image/png','JPEG':'image/jpeg','GIF':'image/gif','WEBP':'image/webp'}.get(kind)
        if not mime:
            invalid('仅支持 PNG/JPEG/GIF/WebP 图片')
        asset_id = uid('asset')
        relative = f'note-assets/{asset_id}'
        with self.store.tx() as db:
            self._row(user,'kh_notes',note_id,'edit')
            with (self.store.root/relative).open('xb') as stream:
                stream.write(data)
            db.execute('INSERT INTO kh_note_assets VALUES(?,?,?,?,?,?)',(asset_id,note_id,name_value(Path(name.replace('\\','/')).name),relative,mime,now()))
        return {'id':asset_id,'url':f'/api/kh/assets/{asset_id}/content','name':Path(name.replace('\\','/')).name}

    def asset(self, user, asset_id):
        row = self.store.one('SELECT * FROM kh_note_assets WHERE id=?',(asset_id,))
        if not row:
            raise ApiError('UNAVAILABLE')
        self.get_note(user,row['note_id'])
        return row


def register(app, store):
    from .identity import get_user
    service = NotesTasksService(store,app.state.content)
    app.state.notes_tasks = service

    @app.get('/api/kh/notes')
    async def notes(request: Request, library_id: str):
        return {'data':service.list_notes(get_user(request),library_id)}

    @app.post('/api/kh/notes')
    async def create_note(request: Request):
        return {'data':service.create_note(get_user(request),await json_body(request))}

    @app.get('/api/kh/notes/{note_id}')
    async def note(note_id: str, request: Request):
        return {'data':service.get_note(get_user(request),note_id)}

    @app.patch('/api/kh/notes/{note_id}')
    async def update_note(note_id: str, request: Request):
        return {'data':service.update_note(get_user(request),note_id,await json_body(request))}

    @app.post('/api/kh/notes/{note_id}/copy')
    async def copy_note(note_id: str, request: Request):
        return {'data':service.copy_note(get_user(request),note_id,await json_body(request))}

    @app.delete('/api/kh/notes/{note_id}')
    async def delete_note(note_id: str, request: Request, revision: int):
        return {'data':service.delete_note(get_user(request),note_id,revision)}

    @app.get('/api/kh/notes/{note_id}/backlinks')
    async def backlinks(note_id: str, request: Request):
        return {'data':service.backlinks(get_user(request),note_id)}

    @app.post('/api/kh/notes/{note_id}/assist')
    async def assist_note(note_id: str, request: Request):
        from .note_assist import assist
        return {'data':await assist(service,get_user(request),note_id,await json_body(request))}

    @app.post('/api/kh/notes/{note_id}/assets')
    async def asset_upload(note_id: str, request: Request):
        actor = get_user(request)
        service._row(actor,'kh_notes',note_id,'edit')
        form = await request.form()
        upload = form.get('file')
        if not upload or not hasattr(upload,'read'):
            invalid('请选择图片文件')
        data = await upload.read(MAX_ASSET_BYTES+1)
        return {'data':service.add_asset(actor,note_id,upload.filename or 'image',data)}

    @app.get('/api/kh/assets/{asset_id}/content')
    async def asset_content(asset_id: str, request: Request):
        row = service.asset(get_user(request),asset_id)
        return FileResponse(store.root/row['blob'],media_type=row['mime'],headers={
            'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
            'Content-Security-Policy':"default-src 'none'; sandbox"})

    @app.get('/api/kh/task-tables')
    async def tables(request: Request, library_id: str):
        return {'data':service.list_tables(get_user(request),library_id)}

    @app.post('/api/kh/task-tables')
    async def create_table(request: Request):
        return {'data':service.create_table(get_user(request),await json_body(request))}

    @app.patch('/api/kh/task-tables/{table_id}')
    async def update_table(table_id: str, request: Request):
        return {'data':service.update_table(get_user(request),table_id,await json_body(request))}

    @app.get('/api/kh/task-tables/{table_id}/tasks')
    async def tasks(table_id: str, request: Request):
        return {'data':service.list_tasks(get_user(request),table_id)}

    @app.post('/api/kh/task-tables/{table_id}/tasks')
    async def create_task(table_id: str, request: Request):
        return {'data':service.create_task(get_user(request),table_id,await json_body(request))}

    @app.get('/api/kh/task-tables/{table_id}/summary')
    async def summary(table_id: str, request: Request):
        return {'data':service.summary(get_user(request),table_id)}

    @app.get('/api/kh/tasks/{task_id}')
    async def task(task_id: str, request: Request):
        return {'data':service.get_task(get_user(request),task_id)}

    @app.patch('/api/kh/tasks/{task_id}')
    async def update_task(task_id: str, request: Request):
        return {'data':service.update_task(get_user(request),task_id,await json_body(request))}

    @app.delete('/api/kh/tasks/{task_id}')
    async def delete_task(task_id: str, request: Request, revision: int):
        return {'data':service.delete_task(get_user(request),task_id,revision)}

    return service


