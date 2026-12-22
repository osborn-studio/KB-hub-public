"""Personal calendar/task bridge. Durable mappings, bounded polling, field conflicts.

Only the authenticated account's private task tables are eligible. Remote reads
never use a tenant token. Deleting a local task detaches it; it does not delete
someone's meeting. Remote cancellations remain visible as cancelled local tasks.
"""
import hashlib
import json
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import Request
from starlette.concurrency import run_in_threadpool

from .content import json_body
from .feishu_access import WRITE_SCOPES
from .identity import get_user
from .store import ApiError, now, uid


def packed(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def instant(value, scale=1, tz='UTC'):
    if not value:
        return None
    if isinstance(value, dict):
        if value.get('date'):
            return datetime.fromisoformat(value['date']).replace(tzinfo=ZoneInfo(tz)).astimezone(timezone.utc).isoformat()
        value = value.get('timestamp')
        if not value or value == '0':
            return None
        return datetime.fromtimestamp(int(value)/scale, timezone.utc).isoformat()
    return datetime.fromisoformat(value.replace('Z', '+00:00')).astimezone(timezone.utc).replace(microsecond=0).isoformat()


def local_value(task):
    return {k: task.get(k) for k in ('title', 'description')} | {
        'start_at': instant(task.get('start_at')), 'due_at': instant(task.get('due_at')),
        'completed': task.get('status') == 'done'}


class FeishuSync:
    def __init__(self, store, notes, access):
        self.store, self.notes, self.access = store, notes, access
        self.locks, self.running, self.next_run = {}, set(), {}
        self.guard = threading.RLock()
        self.wake, self.stop = threading.Event(), threading.Event()
        self.thread = None
        store.execute('''CREATE TABLE IF NOT EXISTS kh_feishu_sync(
            user_id TEXT PRIMARY KEY,config TEXT NOT NULL,state TEXT NOT NULL)''')
        store.execute('''CREATE TABLE IF NOT EXISTS kh_feishu_links(
            user_id TEXT NOT NULL,scope TEXT NOT NULL,kind TEXT NOT NULL,task_id TEXT NOT NULL,
            remote_id TEXT NOT NULL DEFAULT '',snapshot TEXT NOT NULL DEFAULT '{}',
            PRIMARY KEY(user_id,scope,kind,task_id))''')
        store.execute('CREATE INDEX IF NOT EXISTS kh_feishu_links_remote ON kh_feishu_links(user_id,scope,kind,remote_id)')

    def lock(self, user):
        with self.guard:
            return self.locks.setdefault(user['id'], threading.Lock())

    def row(self, user):
        row = self.store.one('SELECT * FROM kh_feishu_sync WHERE user_id=?', (user['id'],))
        return (json.loads(row['config']), json.loads(row['state'])) if row else ({}, {})

    def private_table(self, user, table_id):
        table = self.notes.get_table(user, table_id, 'edit')
        library = self.store.one('SELECT * FROM libraries WHERE id=?', (table['library_id'],))
        if library['space'] != 'personal' or library['owner_id'] != user['id']:
            raise ApiError('FEISHU_PRIVATE_ONLY', '只能同步本人拥有的个人待办分组', 403)
        return table

    def status(self, user):
        user = self.access.actor(user)
        config, state = self.row(user)
        options = self.store.all('''SELECT t.id,t.title,l.name AS library_name,l.id AS library_id
            FROM kh_task_tables t JOIN libraries l ON l.id=t.library_id
            WHERE l.owner_id=? AND l.space='personal' ORDER BY t.title''', (user['id'],))
        options = [x for x in options if self.store.permissions(user, x['library_id'])['read']]
        return {'enabled': bool(config.get('enabled')), 'configured': bool(config),
                'calendar_id': config.get('calendar_id', ''), 'table_ids': config.get('table_ids', []),
                'import_table': config.get('import_table', ''), 'timezone': config.get('timezone', 'Asia/Shanghai'),
                'sync_tasks': config.get('sync_tasks', True), 'options': options,
                'running': user['id'] in self.running, 'interval_seconds': 30,
                'account': self.access.status(user), **state}

    def configure(self, user, body):
        user = self.access.actor(user)
        if not self.lock(user).acquire(False):
            raise ApiError('FEISHU_SYNC_BUSY', '同步进行中，请稍后保存设置', 409)
        try:
            old, state = self.row(user)
            if body.get('enabled') is False and old:
                old['enabled'] = False
                self.save_config(user, old, state)
                return self.status(user)
            tz = body.get('timezone', old.get('timezone', 'Asia/Shanghai'))
            try:
                ZoneInfo(tz)
            except (ZoneInfoNotFoundError, ValueError, TypeError):
                raise ApiError('INVALID_INPUT', '请选择有效时区', 422)
            token, _ = self.access.token(user, personal=True)
            subject = self.access.subject(user)
            calendar_id = body.get('calendar_id') or old.get('calendar_id')
            if not isinstance(calendar_id, str) or len(calendar_id) > 300:
                raise ApiError('INVALID_INPUT', '请选择自己的主日历', 422)
            self.access.own_calendar(user, calendar_id, token)
            scope = hashlib.sha256((self.access.config()['app_id']+':'+subject+':'+calendar_id).encode()).hexdigest()[:24]
            if old and old['scope'] != scope:
                raise ApiError('FEISHU_ACCOUNT_CHANGED', '已绑定其他个人日历。请切回原账号，避免混入旧日程。', 409)
            for row in self.store.all('SELECT user_id,config FROM kh_feishu_sync WHERE user_id<>?', (user['id'],)):
                if json.loads(row['config']).get('scope') == scope:
                    raise ApiError('FEISHU_ACCOUNT_BOUND', '此飞书个人账号已绑定另一个知识库账号', 409)
            table_ids = body.get('table_ids', old.get('table_ids', []))
            if not isinstance(table_ids, list) or len(table_ids) > 30 or not all(isinstance(x, str) for x in table_ids):
                raise ApiError('INVALID_INPUT', '待办分组选择无效', 422)
            for table_id in table_ids:
                self.private_table(user, table_id)
            with self.store.tx() as db:
                import_table = old.get('import_table')
                if not import_table:
                    library_id = uid('lib')
                    db.execute('INSERT INTO libraries VALUES(?,?,?,?,?,?,?,?)',
                               (library_id, '飞书日程', '本人飞书日程与待办', 'personal', user['id'], 0, now(), now()))
                    import_table = uid('table')
                    db.execute('INSERT INTO kh_task_tables VALUES(?,?,?,?,?,?,?)',
                               (import_table, library_id, None, '飞书日程', '[]', 1, now()))
                self.private_table(user, import_table)
                config = {'enabled': True, 'scope': scope, 'subject': subject, 'app_id': self.access.config()['app_id'],
                          'calendar_id': calendar_id, 'import_table': import_table,
                          'table_ids': list(dict.fromkeys([import_table, *table_ids])), 'timezone': tz,
                          'sync_tasks': body.get('sync_tasks', old.get('sync_tasks', True)) is True}
                self.save_config(user, config, state)
            self.access.bind(user, calendar_id, '')
            self.queue(user)
            return self.status(user)
        finally:
            self.lock(user).release()

    def save_config(self, user, config, state):
        self.store.execute('''INSERT INTO kh_feishu_sync VALUES(?,?,?) ON CONFLICT(user_id)
            DO UPDATE SET config=excluded.config,state=excluded.state''', (user['id'], packed(config), packed(state)))

    def queue(self, user):
        self.access.actor(user)
        self.next_run[user['id']] = 0
        self.wake.set()
        return self.status(user)

    def start(self):
        self.thread = threading.Thread(target=self._worker, name='knowhub-personal-feishu', daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        self.wake.set()
        if self.thread:
            self.thread.join()

    def _worker(self):
        while not self.stop.is_set():
            for row in self.store.all('SELECT user_id FROM kh_feishu_sync'):
                if self.stop.is_set():
                    break
                user = self.store.one('SELECT * FROM users WHERE id=?', (row['user_id'],))
                if user and user.get('active') and time.monotonic() >= self.next_run.get(user['id'], 0):
                    self.run(user)
                    self.next_run[user['id']] = time.monotonic()+30
            self.wake.wait(2)
            self.wake.clear()

    def remote_value(self, kind, item, tz):
        description = item.get('description') or ''
        # The marker is metadata for our own writes, not arbitrary task content.
        description = description.split('\n\n[Knowhub-sync:', 1)[0]
        result = {'title': item.get('summary') or '未命名日程', 'description': description}
        if kind == 'event':
            result.update(start_at=instant(item.get('start_time'), tz=tz), due_at=instant(item.get('end_time'), tz=tz))
            result['completed'] = ':done]' in (item.get('description') or '')
        else:
            result.update(start_at=instant(item.get('start'), 1000), due_at=instant(item.get('due'), 1000),
                          completed=bool(item.get('completed_at') and item['completed_at'] != '0'))
            # Feishu allows start-only tasks. Local tasks require a complete interval.
            if result['start_at'] and not result['due_at']:
                result['start_at'] = None
            if result['start_at'] and result['due_at'] and result['due_at'] <= result['start_at']:
                result['start_at'] = None
        return result

    def links(self, user, config):
        return self.store.all('SELECT * FROM kh_feishu_links WHERE user_id=? AND scope=?', (user['id'], config['scope']))

    def save_link(self, user, config, kind, task_id, remote_id, snapshot):
        self.store.execute('''INSERT INTO kh_feishu_links VALUES(?,?,?,?,?,?)
            ON CONFLICT(user_id,scope,kind,task_id) DO UPDATE SET remote_id=excluded.remote_id,snapshot=excluded.snapshot''',
            (user['id'], config['scope'], kind, task_id, remote_id, packed(snapshot)))

    def run(self, user):
        if not self.lock(user).acquire(False):
            return
        changes, errors = 0, []
        config, state = self.row(user)
        try:
            if not config.get('enabled'):
                return
            self.running.add(user['id'])
            user = self.access.actor(user)
            with self.access.lock:
                token, _ = self.access.token(user, personal=True)
                if self.access.subject(user) != config['subject'] or self.access.config()['app_id'] != config['app_id']:
                    raise ApiError('FEISHU_ACCOUNT_CHANGED', '个人账号已变化，请恢复原账号后同步', 409)
                epoch = self.access.epochs.get(user['id'], 0)
            deadline = time.monotonic()+90

            def validate():
                if self.stop.is_set() or time.monotonic() > deadline:
                    raise ApiError('FEISHU_SYNC_CONTINUE', '本轮已到时限，剩余内容将在下一轮继续', 409)
                self.access.actor(user)
                if not self.access.account(user) or self.access.epochs.get(user['id'], 0) != epoch:
                    raise ApiError('FEISHU_ACCOUNT_CHANGED', '个人连接已变化，同步已停止', 409)

            def call(method, path, **kwargs):
                validate()
                result = self.access._json(method, path, token=token, **kwargs).get('data') or {}
                validate()
                return result

            self.access.own_calendar(user, config['calendar_id'], token)
            for table_id in config['table_ids']:
                self.private_table(user, table_id)
            calendar_path = 'calendar/v4/calendars/'+quote(config['calendar_id'], safe='')+'/events'
            remote = {'event': {}, 'task': {}}
            today = datetime.now(timezone.utc)
            # Expand recurring instances, in windows strictly shorter than Feishu's 40-day limit.
            for offset in (-30, 0, 30, 60):
                start = today+timedelta(days=offset)
                result = call('GET', calendar_path+'/instance_view', params={
                    'start_time': str(int(start.timestamp())), 'end_time': str(int((start+timedelta(days=30)).timestamp()))})
                rows = result.get('items') or []
                if len(rows) >= 1000:
                    raise ApiError('FEISHU_SYNC_LIMIT', '该时间段超过 1000 条日程，请缩小日程范围后重试', 409)
                remote['event'].update({x['event_id']: x for x in rows})
            if config['sync_tasks']:
                page = ''
                for _ in range(20):
                    result = call('GET', 'task/v2/tasks', params={'type': 'my_tasks', 'page_size': 100, 'page_token': page, 'user_id_type': 'open_id'})
                    remote['task'].update({x['guid']: x for x in result.get('items') or []})
                    if not result.get('has_more'):
                        break
                    page = result.get('page_token') or ''
                    if not page:
                        raise ApiError('FEISHU_SYNC_PAGING', '飞书分页信息不完整，下轮将重试', 502)
                else:
                    raise ApiError('FEISHU_SYNC_LIMIT', '个人任务超过 2000 条，请整理后重试', 409)
            links = self.links(user, config)
            # Recover any create whose response/commit was interrupted using durable marker + idempotency key.
            marker = '[Knowhub-sync:'+config['scope']+':'
            for kind, items in remote.items():
                known = {x['remote_id'] for x in links if x['kind'] == kind}
                for remote_id, item in items.items():
                    if remote_id in known or item.get('status') == 'cancelled':
                        continue
                    description = item.get('description') or ''
                    if marker in description:
                        task_id = description.split(marker, 1)[1].split(':', 1)[0]
                        pending = next((x for x in links if x['task_id'] == task_id and x['kind'] == kind), None)
                        if pending:
                            pending['remote_id'] = remote_id
                            self.save_link(user, config, kind, task_id, remote_id, json.loads(pending['snapshot']))
                        continue
                    value = self.remote_value(kind, item, config['timezone'])
                    body = {k:v for k,v in value.items() if k != 'completed'} | {'status': 'done' if value['completed'] else 'todo'}
                    if self.stop.is_set() or time.monotonic() > deadline or changes >= 50:
                        raise ApiError('FEISHU_SYNC_CONTINUE', '本轮已导入部分记录，剩余内容将在下一轮继续', 409)
                    with self.access.lock:
                        validate()
                        self.notes.create_task(user, config['import_table'], body, on_create=lambda task:
                            self.save_link(user, config, kind, task['id'], remote_id, {'local': local_value(task), 'remote': value, 'origin': kind}))
                    changes += 1
            links = self.links(user, config)
            tasks = []
            for table_id in config['table_ids']:
                tasks.extend(self.notes.list_tasks(user, table_id))
            # Persist an outbox row before an external create. Same task/kind always uses same UUID.
            for task in tasks:
                owned = [x for x in links if x['task_id'] == task['id']]
                for kind in ('task', 'event'):
                    if any(x['kind'] == kind for x in owned) or task['status'] == 'cancelled':
                        continue
                    if kind == 'task' and (not config['sync_tasks'] or any(json.loads(x['snapshot']).get('origin') == 'event' for x in owned)):
                        continue
                    if kind == 'event' and not (task.get('start_at') and task.get('due_at')):
                        continue
                    self.save_link(user, config, kind, task['id'], '', {'origin': 'local'})
            writable = self.access.status(user)['write_ready']
            for link in self.links(user, config):
                if self.stop.is_set() or time.monotonic() > deadline:
                    errors.append({'code':'FEISHU_SYNC_CONTINUE','message':'剩余记录将在下一轮继续同步'})
                    break
                kind = link['kind']
                if kind == 'task' and not config['sync_tasks']:
                    continue
                snap = json.loads(link['snapshot'])
                if snap.get('detached'):
                    continue
                row = self.store.one('SELECT * FROM kh_tasks WHERE id=?', (link['task_id'],))
                if not row or row['deleted']:
                    self.save_link(user, config, kind, link['task_id'], link['remote_id'], {**snap, 'detached': True})
                    continue
                if row['table_id'] not in config['table_ids']:
                    continue
                try:
                    validate()
                    task = self.notes.get_task(user, link['task_id'])
                    value = local_value(task)
                    item = remote[kind].get(link['remote_id'])
                    path = calendar_path if kind == 'event' else 'task/v2/tasks'
                    if link['remote_id'] and not item:
                        data = call('GET', path+'/'+quote(link['remote_id'], safe=''))
                        item = data.get('event' if kind == 'event' else 'task')
                        if not item:
                            raise ApiError('FEISHU_REMOTE_MISSING', '关联记录暂不可读，保留本地待办', 409)
                    if item and item.get('status') == 'cancelled':
                        if task['status'] != 'cancelled':
                            with self.access.lock:
                                validate()
                                self.notes.update_task(user, task['id'], {'revision': task['revision'], 'status': 'cancelled'})
                            changes += 1
                        continue
                    if task['status'] == 'cancelled':
                        continue
                    current = self.remote_value(kind, item, config['timezone']) if item else value
                    target = dict(value)
                    conflicts = []
                    for key in value:
                        local_changed = value[key] != snap.get('local', value).get(key)
                        remote_changed = current[key] != snap.get('remote', current).get(key)
                        if local_changed and remote_changed and value[key] != current[key]:
                            conflicts.append(key)
                        elif remote_changed:
                            target[key] = current[key]
                    if conflicts:
                        raise ApiError('FEISHU_SYNC_CONFLICT', '两边同时修改了 '+', '.join(conflicts)+'，请统一内容后重试', 409)
                    if not item or target != current:
                        if not writable:
                            raise ApiError('FEISHU_WRITE_REQUIRED', '日程已导入；同步回飞书需要重新授权读写权限', 409)
                        if kind == 'event' and not (target['start_at'] and target['due_at']):
                            raise ApiError('FEISHU_TIME_REQUIRED', '已关联日程需要同时保留开始和截止时间', 409)
                        payload = self.payload(kind, target, config, task['id'], item)
                        if not item:
                            key = str(uuid.uuid5(uuid.NAMESPACE_URL, config['scope']+':'+kind+':'+task['id']))
                            if kind == 'task':
                                payload['client_token'] = key
                                payload['members'] = [{'id': config['subject'], 'type': 'user', 'role': 'assignee'}]
                            else:
                                payload['visibility'] = 'private'
                                payload['attendee_ability'] = 'none'
                            result = call('POST', path, payload=payload, params={'idempotency_key': key} if kind == 'event' else {'user_id_type':'open_id'})
                            item = result.get('event' if kind == 'event' else 'task') or {}
                            remote_id = item.get('event_id' if kind == 'event' else 'guid')
                            if not remote_id:
                                raise ApiError('FEISHU_REMOTE_MISSING', '飞书未返回记录编号，下轮将重试', 502)
                            link['remote_id'] = remote_id
                            # Record external identity before attempting another local write.
                            self.save_link(user, config, kind, task['id'], remote_id, snap)
                        else:
                            changed_fields = {key for key in target if target[key] != current[key]}
                            fields = set()
                            if 'title' in changed_fields:
                                fields.add('summary')
                            if 'description' in changed_fields or 'completed' in changed_fields:
                                fields.add('description')
                            if 'completed' in changed_fields and kind == 'task':
                                fields.add('completed_at')
                            if {'start_at', 'due_at'} & changed_fields:
                                fields.update(('start_time','end_time') if kind == 'event' else ('start','due'))
                            if kind == 'event':
                                fields.add('need_notification')
                            payload = {key: val for key, val in payload.items() if key in fields}
                            if kind == 'task':
                                payload = {'task': payload, 'update_fields': list(payload)}
                            call('PATCH', path+'/'+quote(link['remote_id'], safe=''), payload=payload)
                    if target != value:
                        body = {k:v for k,v in target.items() if k != 'completed'}
                        body['status'] = 'done' if target['completed'] else ('todo' if task['status'] == 'done' else task['status'])
                        with self.access.lock:
                            validate()
                            task = self.notes.update_task(user, task['id'], {'revision': task['revision'], **body})
                        changes += 1
                    snapshot = {'local': local_value(task), 'remote': target, 'origin': snap.get('origin', 'local')}
                    if snapshot != snap:
                        self.save_link(user, config, kind, task['id'], link['remote_id'], snapshot)
                except ApiError as exc:
                    errors.append({'task_id': link['task_id'], 'code': exc.code, 'message': exc.message})
            if not writable and not errors:
                errors.append({'code': 'FEISHU_WRITE_REQUIRED', 'message': '当前仅导入；请重新授权以开启双向同步'})
        except ApiError as exc:
            errors.append({'code': exc.code, 'message': exc.message})
        except Exception:
            errors.append({'code': 'FEISHU_SYNC_ERROR', 'message': '同步未完成，原数据已保留，请稍后重试'})
        finally:
            if config:
                state = {'last_sync': now(), 'change_token': int(state.get('change_token', 0))+changes,
                         'errors': errors[:20], 'error_count': len(errors), 'changed': changes}
                # Disconnect can revoke an account while a request is in flight.
                # Never resurrect its enabled flag when recording the outcome.
                current_config, _ = self.row(user)
                self.save_config(user, current_config or config, state)
            self.running.discard(user['id'])
            self.lock(user).release()

    def payload(self, kind, value, config, task_id, previous):
        marker = '\n\n[Knowhub-sync:'+config['scope']+':'+task_id+(':'+('done' if value['completed'] else 'open'))+']'
        payload = {'summary': value['title'], 'description': value['description']+marker}
        if kind == 'event':
            payload['need_notification'] = False
            for source, field in (('start_at', 'start_time'), ('due_at', 'end_time')):
                stamp = datetime.fromisoformat(value[source])
                if previous and (previous.get(field) or {}).get('date'):
                    payload[field] = {'date': stamp.astimezone(ZoneInfo(config['timezone'])).date().isoformat()}
                else:
                    payload[field] = {'timestamp': str(int(stamp.timestamp())), 'timezone': config['timezone']}
        else:
            for source, field in (('start_at', 'start'), ('due_at', 'due')):
                payload[field] = {'timestamp': str(int(datetime.fromisoformat(value[source]).timestamp()*1000)) if value[source] else '0', 'is_all_day': bool(previous and (previous.get(field) or {}).get('is_all_day'))}
            completed = bool(previous and previous.get('completed_at') and previous['completed_at'] != '0')
            if not previous or completed != value['completed']:
                payload['completed_at'] = str(int(time.time()*1000)) if value['completed'] else '0'
        return payload


def register_sync(app, service):
    sync = FeishuSync(service.store, app.state.notes_tasks, service.access)
    app.state.feishu_sync = sync
    service.sync = sync

    @app.get('/api/kh/feishu/sync')
    def status(request: Request):
        return {'data': sync.status(get_user(request))}

    @app.post('/api/kh/feishu/sync/config')
    async def configure(request: Request):
        return {'data': await run_in_threadpool(sync.configure, get_user(request), await json_body(request))}

    @app.post('/api/kh/feishu/sync/run')
    def run(request: Request):
        return {'data': sync.queue(get_user(request))}
