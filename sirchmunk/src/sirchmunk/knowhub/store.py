"""Durable product metadata and authorization; independent of legacy API state."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import threading
import uuid
from . import database
from .answer_access import answer_read


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def uid(prefix: str = 'obj') -> str:
    return f'{prefix}_{uuid.uuid4().hex}'


class ApiError(Exception):
    def __init__(self, code: str, message: str = '当前对象不可用或无权访问', status: int = 404):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


class Store:
    def __init__(self, root: str | Path, *, api_owner=False):
        self.root = Path(root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.db = database.connect(self.root)
        try:
            if api_owner:
                from .runtime_guard import RuntimeGuard
                self.runtime_guard = RuntimeGuard(self)
                if getattr(self.db, 'engine', None) == 'postgresql':
                    self.db.runtime_guard = self.runtime_guard
            self._initialize()
        except BaseException:
            self.close()
            raise

    def _initialize(self):
        self.db.executescript('''
        CREATE TABLE IF NOT EXISTS schema_versions(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS users(
          id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
          password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member')),
          active INTEGER NOT NULL DEFAULT 1, department_id TEXT, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS departments(id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT, created_at TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at REAL NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS libraries(
          id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
          space TEXT NOT NULL CHECK(space IN ('personal','company')), owner_id TEXT NOT NULL,
          public INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY, library_id TEXT NOT NULL REFERENCES libraries(id), parent_id TEXT,
          name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS library_tombstones(library_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, library_id TEXT NOT NULL REFERENCES libraries(id), folder_id TEXT,
          subject_type TEXT NOT NULL CHECK(subject_type IN ('user','department','everyone')), subject_id TEXT NOT NULL DEFAULT '',
          can_read INTEGER NOT NULL DEFAULT 0, can_upload INTEGER NOT NULL DEFAULT 0, can_edit INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS grants_scope ON grants(library_id,folder_id);
        CREATE TABLE IF NOT EXISTS grant_answer_policies(
          grant_id TEXT PRIMARY KEY REFERENCES grants(id) ON DELETE CASCADE,
          allowed INTEGER NOT NULL CHECK(allowed IN (0,1)));
        CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, action TEXT NOT NULL,
          object_type TEXT NOT NULL, object_id TEXT NOT NULL, space TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS models(id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL DEFAULT 'openai',
          base_url TEXT NOT NULL, model TEXT NOT NULL, key_cipher TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
          version INTEGER NOT NULL DEFAULT 1, test_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS model_versions(model_id TEXT NOT NULL, version INTEGER NOT NULL, config_json TEXT NOT NULL,
          created_at TEXT NOT NULL, PRIMARY KEY(model_id,version));
        CREATE TABLE IF NOT EXISTS model_bindings(purpose TEXT PRIMARY KEY, model_id TEXT NOT NULL REFERENCES models(id));
        CREATE TABLE IF NOT EXISTS usage(id TEXT PRIMARY KEY, call_id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL,
          model_id TEXT, model TEXT NOT NULL, config_version INTEGER, purpose TEXT NOT NULL, task_id TEXT,
          input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER, status TEXT NOT NULL,
          created_at TEXT NOT NULL, completed_at TEXT);
        CREATE TABLE IF NOT EXISTS kh_runtime_logs(id TEXT PRIMARY KEY,created_at TEXT NOT NULL,level TEXT NOT NULL,
          component TEXT NOT NULL,code TEXT NOT NULL,message TEXT NOT NULL,task_id TEXT,conversation_id TEXT,
          source_id TEXT,call_id TEXT,details_json TEXT NOT NULL DEFAULT '{}');
        CREATE INDEX IF NOT EXISTS kh_runtime_logs_time ON kh_runtime_logs(created_at DESC);
        CREATE INDEX IF NOT EXISTS kh_runtime_logs_task ON kh_runtime_logs(task_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS kh_message_errors(message_id TEXT PRIMARY KEY,code TEXT NOT NULL,message TEXT NOT NULL,log_id TEXT);
        CREATE TABLE IF NOT EXISTS kh_usage_details(call_id TEXT PRIMARY KEY,provider_usage_json TEXT NOT NULL DEFAULT '{}',
          receipt_id TEXT,finish_reason TEXT,duration_ms INTEGER,phase TEXT,usage_basis TEXT NOT NULL DEFAULT 'unknown');
        ''')
        self.execute('INSERT OR IGNORE INTO schema_versions VALUES(1,?)', (now(),))

    def one(self, sql: str, args=()) -> dict | None:
        with self.lock:
            row = self.db.execute(sql, args).fetchone()
            return dict(row) if row else None

    def all(self, sql: str, args=()) -> list[dict]:
        with self.lock:
            return [dict(row) for row in self.db.execute(sql, args).fetchall()]

    def execute(self, sql: str, args=()):
        with self.lock:
            return self.db.execute(sql, args)

    @contextmanager
    def tx(self):
        with self.lock:
            with database.transaction(self.db) as db:
                yield db

    def close(self):
        with self.lock:
            try:
                self.db.close()
            finally:
                guard = getattr(self, 'runtime_guard', None)
                if guard is not None:
                    guard.close()

    def audit(self, user: dict, action: str, object_type: str, object_id: str, space: str, detail=None):
        self.execute('INSERT INTO audit VALUES(?,?,?,?,?,?,?,?)',
                     (uid('au'), user['id'], action, object_type, object_id, space, json.dumps(detail or {}, ensure_ascii=False), now()))

    def runtime_log(self, component, level, code, message, *, task_id=None, conversation_id=None,
                    source_id=None, call_id=None, details=None, log_id=None, created_at=None):
        from .runtime import redact
        import os
        log_id = log_id or uid('log')
        allowed = {'model', 'purpose', 'config_version', 'http_status', 'duration_ms', 'exception_type', 'attempt', 'stage', 'method', 'path',
                   'response_headers_ms','first_answer_delta_ms','native_calls','locator','candidate_blocks','projected_blocks'}
        safe = {k: redact(str(v)) for k, v in (details or {}).items() if k in allowed}
        self.execute('INSERT OR IGNORE INTO kh_runtime_logs VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                     (log_id,created_at or now(),level,component,code,redact(message),task_id,conversation_id,source_id,call_id,json.dumps(safe,ensure_ascii=False)))
        limit=max(100,min(100000,int(os.getenv('KNOWHUB_RUNTIME_LOG_LIMIT','10000'))))
        self.execute('DELETE FROM kh_runtime_logs WHERE id IN (SELECT id FROM kh_runtime_logs ORDER BY created_at DESC LIMIT -1 OFFSET ?)',(limit,))
        return log_id

    def current_user(self, user: dict) -> dict:
        """Refresh roles/status for long-lived streams before releasing sensitive data."""
        row = self.one('SELECT id,username,name,role,active,department_id FROM users WHERE id=?', (user['id'],))
        if row is None:
            raise ApiError('AUTH_REQUIRED','账号或会话已失效，请重新登录',401)
        return row

    def folder_chain(self, library_id: str, folder_id: str | None) -> list[str]:
        chain, seen = [], set()
        while folder_id:
            if folder_id in seen:
                raise ApiError('INVALID_HIERARCHY')
            seen.add(folder_id)
            row = self.one('SELECT * FROM folders WHERE id=? AND library_id=?', (folder_id, library_id))
            if row is None:
                raise ApiError('UNAVAILABLE')
            chain.append(folder_id)
            folder_id = row['parent_id']
        return list(reversed(chain))

    def permissions(self, user: dict, library_id: str, folder_id: str | None = None) -> dict:
        if self.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_tombstones'") and self.one(
                'SELECT 1 FROM library_tombstones WHERE library_id=?', (library_id,)):
            raise ApiError('UNAVAILABLE')
        library = self.one('SELECT * FROM libraries WHERE id=?', (library_id,))
        if library is None:
            raise ApiError('UNAVAILABLE')
        chain = self.folder_chain(library_id, folder_id)
        actions = ('read', 'answer', 'upload', 'edit', 'delete', 'manage')
        if not user.get('active'):
            return dict.fromkeys(actions, False)
        if library['space'] == 'personal':
            owner = library['owner_id'] == user['id']
            return dict.fromkeys(actions, owner)
        if user.get('role') == 'admin':
            return dict.fromkeys(actions, True)
        effective = {'read': bool(library['public']), 'upload': False, 'edit': False}
        answer_allowed = True
        department_ids, department = set(), user.get('department_id')
        while department and department not in department_ids:
            department_ids.add(department)
            row = self.one('SELECT parent_id FROM departments WHERE id=?', (department,))
            department = row['parent_id'] if row else None
        for level, fid in enumerate([None] + chain):
            rows = self.all('SELECT g.*,p.allowed AS answer_policy FROM grants g LEFT JOIN grant_answer_policies p '
                            'ON p.grant_id=g.id WHERE g.library_id=? AND g.folder_id IS ?', (library_id, fid))
            matched = [r for r in rows if r['subject_type'] == 'everyone' or
                       (r['subject_type'] == 'user' and r['subject_id'] == user['id']) or
                       (r['subject_type'] == 'department' and r['subject_id'] in department_ids)]
            grants = {action: any(bool(r['can_' + action]) for r in matched) for action in ('read', 'upload', 'edit')}
            # An explicit AI restriction wins over broad public/department grants
            # and cannot be widened by a child folder. Legacy grants inherit read.
            answer_allowed = answer_allowed and not any(r['answer_policy'] == 0 for r in matched)
            if level == 0:
                effective = {action: effective[action] or grants[action] for action in effective}
            elif rows:
                effective = {action: effective[action] and grants[action] for action in effective}
        effective['upload'] = effective['upload'] and effective['read']
        effective['edit'] = effective['edit'] and effective['read']
        effective['answer'] = effective['read'] and answer_allowed
        result = {**effective, 'delete': False, 'manage': False}
        if answer_read.get() and not result['answer']:
            return dict.fromkeys(actions, False)
        return result

    def authorize(self, user: dict, library_id: str, action: str, folder_id: str | None = None) -> dict:
        permissions = self.permissions(user, library_id, folder_id)
        if not permissions.get(action, False):
            raise ApiError('UNAVAILABLE')
        return permissions

    def require_admin(self, user: dict):
        if not user.get('active') or user.get('role') != 'admin':
            raise ApiError('FORBIDDEN', '需要公司管理员权限', 403)
