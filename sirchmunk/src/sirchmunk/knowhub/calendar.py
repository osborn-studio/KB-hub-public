"""Knowledge-library calendars with live ACLs and optimistic revisions."""
from datetime import datetime, timezone
from urllib.parse import urlsplit

from fastapi import Request

from .content import json_body, name_value
from .identity import get_user
from .notes_tasks import invalid, revision
from .store import ApiError, now, uid


def timestamp(value):
    if not isinstance(value, str):
        invalid('请填写有效的起止时间')
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if parsed.tzinfo is None:
            invalid('日程时间需要包含时区')
        return parsed.astimezone(timezone.utc).isoformat(timespec='microseconds')
    except ValueError:
        invalid('日期格式无效')


class CalendarService:
    def __init__(self, store):
        self.store = store
        with store.lock:
            store.db.executescript('''CREATE TABLE IF NOT EXISTS kh_calendar_events(
              id TEXT PRIMARY KEY, library_id TEXT NOT NULL, owner_id TEXT NOT NULL,
              title TEXT NOT NULL, start_at TEXT NOT NULL, end_at TEXT NOT NULL,
              all_day INTEGER NOT NULL DEFAULT 0, participants TEXT NOT NULL DEFAULT '',
              location TEXT NOT NULL DEFAULT '', meeting_url TEXT NOT NULL DEFAULT '',
              description TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
              updated_at TEXT NOT NULL);
              CREATE INDEX IF NOT EXISTS kh_calendar_library_time ON kh_calendar_events(library_id,start_at,end_at);''')

    def actor(self, user):
        actor = self.store.current_user(user)
        if not actor['active']:
            raise ApiError('AUTH_REQUIRED', '账号已停用', 401)
        return actor

    def get(self, user, event_id, action='read'):
        actor = self.actor(user)
        row = self.store.one('SELECT * FROM kh_calendar_events WHERE id=?', (event_id,))
        if not row:
            raise ApiError('UNAVAILABLE')
        row['permissions'] = self.store.authorize(actor, row['library_id'], action)
        row['all_day'] = bool(row['all_day'])
        return row

    def list(self, user, library_id, start, end):
        actor = self.actor(user)
        self.store.authorize(actor, library_id, 'read')
        start, end = timestamp(start), timestamp(end)
        if start >= end:
            invalid('结束时间必须晚于开始时间')
        return [self.get(actor, row['id']) for row in self.store.all(
            'SELECT id FROM kh_calendar_events WHERE library_id=? AND start_at<? AND end_at>? ORDER BY start_at,id',
            (library_id, end, start))]

    def save(self, user, body, event_id=None):
        actor = self.actor(user)
        with self.store.tx() as db:
            previous = self.get(actor, event_id, 'edit') if event_id else {}
            library = previous.get('library_id') or body.get('library_id')
            if not isinstance(library, str):
                invalid('请选择知识库')
            self.store.authorize(actor, library, 'edit' if event_id else 'upload')
            if event_id:
                revision(body.get('revision'), previous['revision'])
            row = {key: body.get(key, previous.get(key, default)) for key, default in (
                ('title', ''), ('start_at', None), ('end_at', None), ('all_day', False),
                ('participants', ''), ('location', ''), ('meeting_url', ''), ('description', ''))}
            row['title'] = name_value(row['title'])
            row['start_at'], row['end_at'] = timestamp(row['start_at']), timestamp(row['end_at'])
            if row['start_at'] >= row['end_at']:
                invalid('结束时间必须晚于开始时间')
            if not isinstance(row['all_day'], bool):
                invalid('全天标记无效')
            for key in ('participants', 'location', 'meeting_url', 'description'):
                if not isinstance(row[key], str) or len(row[key]) > 10000:
                    invalid('日程字段过长或格式无效')
            if row['meeting_url']:
                try:
                    url = urlsplit(row['meeting_url'])
                    if url.scheme not in ('http', 'https') or not url.hostname or url.username or url.password:
                        invalid('会议链接需为 http 或 https 地址')
                except ValueError:
                    invalid('会议链接格式无效')
            row.update(id=event_id or uid('cal'), library_id=library, owner_id=previous.get('owner_id', actor['id']),
                       revision=previous.get('revision', 0)+1, updated_at=now())
            keys = list(row)
            if event_id:
                db.execute('UPDATE kh_calendar_events SET '+','.join(k+'=?' for k in keys if k!='id')+' WHERE id=?',
                           [row[k] for k in keys if k!='id']+[event_id])
            else:
                db.execute('INSERT INTO kh_calendar_events('+','.join(keys)+') VALUES('+','.join('?' for _ in keys)+')',
                           [row[k] for k in keys])
            self.store.audit(actor, 'calendar.update' if event_id else 'calendar.create', 'calendar', row['id'], 'company')
        return self.get(actor, row['id'])

    def delete(self, user, event_id, expected):
        actor = self.actor(user)
        with self.store.tx() as db:
            row = self.get(actor, event_id, 'delete')
            revision(expected, row['revision'])
            db.execute('DELETE FROM kh_calendar_events WHERE id=?', (event_id,))
            self.store.audit(actor, 'calendar.delete', 'calendar', event_id, 'company')
        return {'ok': True}


def register(app, store):
    service = CalendarService(store)
    app.state.calendar = service

    @app.get('/api/kh/calendar/events')
    async def events(request: Request, library_id: str, start: str, end: str):
        return {'data': service.list(get_user(request), library_id, start, end)}

    @app.post('/api/kh/calendar/events')
    async def create(request: Request):
        return {'data': service.save(get_user(request), await json_body(request))}

    @app.patch('/api/kh/calendar/events/{event_id}')
    async def update(event_id: str, request: Request):
        return {'data': service.save(get_user(request), await json_body(request), event_id)}

    @app.delete('/api/kh/calendar/events/{event_id}')
    async def delete(event_id: str, request: Request, revision: int):
        return {'data': service.delete(get_user(request), event_id, revision)}
