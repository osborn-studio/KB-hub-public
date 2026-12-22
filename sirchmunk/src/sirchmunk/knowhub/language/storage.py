"""Durable queue and private audio; fenced leases never retry uncertain calls."""
from contextlib import contextmanager
import json
import sqlite3
import threading
import time
import uuid

from ..store import ApiError
from .. import database


def packed(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


class LanguageStorage:
    def __init__(self, root):
        self.lock = threading.RLock()
        self.db = database.connect(root, language=True)
        self.db.executescript('''
          CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL,
            cache_key TEXT NOT NULL, status TEXT NOT NULL, snapshot TEXT NOT NULL, config TEXT NOT NULL,
            result TEXT NOT NULL DEFAULT '{}', error TEXT, lease_token TEXT, lease_until REAL,
            created REAL NOT NULL, updated REAL NOT NULL, expires REAL NOT NULL,
            started REAL, usage TEXT NOT NULL DEFAULT '{}');
          CREATE INDEX IF NOT EXISTS tasks_cache ON tasks(user_id,cache_key,status);
          CREATE INDEX IF NOT EXISTS tasks_queue ON tasks(status,created);
          CREATE TABLE IF NOT EXISTS audio(task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
            segment INTEGER NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL,
            PRIMARY KEY(task_id,segment));
          CREATE TABLE IF NOT EXISTS worker(id INTEGER PRIMARY KEY CHECK(id=1),seen REAL NOT NULL);
        ''')
        columns={row['name'] for row in self.db.execute('PRAGMA table_info(tasks)')}
        for name,definition in (('started','REAL'),('usage',"TEXT NOT NULL DEFAULT '{}'")):
            if name not in columns:
                self.db.execute(f'ALTER TABLE tasks ADD COLUMN {name} {definition}')

    @contextmanager
    def tx(self):
        with self.lock:
            with database.transaction(self.db) as db:
                yield db

    def close(self):
        with self.lock:
            self.db.close()

    def get_config(self, default):
        with self.lock:
            row = self.db.execute('SELECT value FROM config WHERE id=1').fetchone()
            value=json.loads(packed(default))
            if row:
                saved=json.loads(row['value'])
                for key,item in saved.items():
                    if isinstance(item,dict) and isinstance(value.get(key),dict): value[key].update(item)
                    else: value[key]=item
            return value

    def set_config(self, value):
        with self.tx() as db:
            db.execute('INSERT INTO config VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value', (packed(value),))

    def get(self, task_id):
        with self.lock:
            row = self.db.execute('SELECT * FROM tasks WHERE id=? AND expires>?', (task_id,time.time())).fetchone()
            return dict(row) if row else None

    def enqueue(self, user_id, kind, key, snapshot, config, limits):
        instant = time.time()
        with self.tx() as db:
            db.execute("UPDATE tasks SET status='interrupted',error=?,updated=?,lease_token=NULL WHERE status='running' AND lease_until<=?", (packed({'code':'LANGUAGE_INTERRUPTED','message':'任务执行中断，外部调用结果未知；请手动重试'}),instant,instant))
            db.execute('DELETE FROM tasks WHERE expires<? AND status NOT IN (\'queued\',\'running\')', (instant,))
            row = db.execute("SELECT * FROM tasks WHERE user_id=? AND cache_key=? AND expires>? AND status IN ('queued','running','ready') ORDER BY created DESC LIMIT 1", (user_id,key,instant)).fetchone()
            if row:
                return dict(row)
            count = db.execute("SELECT count(*) FROM tasks WHERE user_id=? AND status IN ('queued','running')", (user_id,)).fetchone()[0]
            if count >= limits['max_pending']:
                raise ApiError('LANGUAGE_QUEUE_FULL','当前任务较多，请等待已有任务完成',429)
            total=db.execute("SELECT count(*) FROM tasks WHERE status IN ('queued','running')").fetchone()[0]
            recent=db.execute('SELECT count(*) FROM tasks WHERE user_id=? AND created>?',(user_id,instant-60)).fetchone()[0]
            if total>=limits.get('max_queue',200) or recent>=limits.get('per_user_per_minute',20):
                raise ApiError('LANGUAGE_RATE_LIMIT','语言服务繁忙或操作过于频繁，请稍后重试',429)
            task_id = 'lang_' + uuid.uuid4().hex
            db.execute('INSERT INTO tasks(id,user_id,kind,cache_key,status,snapshot,config,created,updated,expires) VALUES(?,?,?,?,?,?,?,?,?,?)',
                       (task_id,user_id,kind,key,'queued',packed(snapshot),packed(config),instant,instant,instant+limits['cache_days']*86400))
            return dict(db.execute('SELECT * FROM tasks WHERE id=?',(task_id,)).fetchone())

    def claim(self, lease_seconds=90):
        instant = time.time()
        with self.tx() as db:
            db.execute('INSERT INTO worker VALUES(1,?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen',(instant,))
            db.execute("UPDATE tasks SET status='interrupted',error=?,updated=?,lease_token=NULL WHERE status='running' AND lease_until<=?", (packed({'code':'LANGUAGE_INTERRUPTED','message':'任务执行中断，外部调用结果未知；请手动重试'}),instant,instant))
            db.execute("UPDATE tasks SET status='failed',error=?,updated=? WHERE status='queued' AND expires<=?", (packed({'code':'LANGUAGE_EXPIRED','message':'任务已过期，请重新操作'}),instant,instant))
            db.execute("DELETE FROM tasks WHERE expires<=? AND status NOT IN ('running','queued')",(instant,))
            row = db.execute("SELECT id FROM tasks WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
            if not row:
                return None
            token = uuid.uuid4().hex
            db.execute("UPDATE tasks SET status='running',lease_token=?,lease_until=?,updated=?,started=? WHERE id=?",(token,instant+lease_seconds,instant,instant,row['id']))
            return dict(db.execute('SELECT * FROM tasks WHERE id=?',(row['id'],)).fetchone())

    def heartbeat(self, task_id, token, lease_seconds=90):
        with self.tx() as db:
            db.execute('INSERT INTO worker VALUES(1,?) ON CONFLICT(id) DO UPDATE SET seen=excluded.seen',(time.time(),))
            return db.execute("UPDATE tasks SET lease_until=? WHERE id=? AND status='running' AND lease_token=? AND lease_until>?", (time.time()+lease_seconds,task_id,token,time.time())).rowcount == 1

    def worker_status(self):
        with self.lock:
            row=self.db.execute('SELECT seen FROM worker WHERE id=1').fetchone()
            return {'available':bool(row and row['seen']>time.time()-60),'last_seen':row['seen'] if row else None}

    def record_call(self, task_id, token, input_chars, output_chars=0, started=False):
        with self.tx() as db:
            row=db.execute("SELECT usage FROM tasks WHERE id=? AND status='running' AND lease_token=? AND lease_until>?",(task_id,token,time.time())).fetchone()
            if not row:
                raise ApiError('LANGUAGE_INTERRUPTED','任务租约已失效',409)
            value=json.loads(row['usage'])
            value['calls_started']=value.get('calls_started',0)+int(started)
            value['input_characters']=value.get('input_characters',0)+input_chars
            value['output_characters']=value.get('output_characters',0)+output_chars
            value['cost']=None
            db.execute('UPDATE tasks SET usage=?,updated=? WHERE id=?',(packed(value),time.time(),task_id))

    def publish(self, task_id, token, result, ready=False, audio=None, max_audio_bytes=100*1024*1024):
        with self.tx() as db:
            row = db.execute("SELECT user_id FROM tasks WHERE id=? AND status='running' AND lease_token=? AND lease_until>?", (task_id,token,time.time())).fetchone()
            if not row:
                return False
            if audio is not None:
                index, blob, mime = audio
                used = db.execute('SELECT coalesce(sum(length(a.content)),0) FROM audio a JOIN tasks t ON t.id=a.task_id WHERE t.user_id=?',(row['user_id'],)).fetchone()[0]
                if used+len(blob)>max_audio_bytes:
                    raise ApiError('LANGUAGE_AUDIO_LIMIT','音频缓存已达到上限，请联系管理员清理或调整限额',429)
                db.execute('INSERT INTO audio VALUES(?,?,?,?)',(task_id,index,mime,blob))
            db.execute('UPDATE tasks SET result=?,status=?,updated=? WHERE id=?',(packed(result),'ready' if ready else 'running',time.time(),task_id))
            return True

    def fail(self, task_id, token, error):
        with self.tx() as db:
            db.execute("UPDATE tasks SET status='failed',error=?,updated=? WHERE id=? AND status='running' AND lease_token=? AND lease_until>?", (packed(error),time.time(),task_id,token,time.time()))

    def audio(self, task_id, index):
        with self.lock:
            row = self.db.execute('SELECT content,mime FROM audio WHERE task_id=? AND segment=?',(task_id,index)).fetchone()
            if not row:
                raise ApiError('UNAVAILABLE')
            return bytes(row['content']),row['mime']
