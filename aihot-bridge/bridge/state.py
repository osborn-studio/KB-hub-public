"""state.sqlite:游标、文档映射、撤回记录、同步日志。方案 §7(v2)。

v2(MiniMax 审查后):WAL + busy_timeout(P1-09)、schema_version 迁移钩子(P1-17)、
removed_items 表(P1-11)、非终态文档补扫查询(P1-05)、日志清理。

不变式(v2 措辞):游标推进 ⟺ 该批内容已成功上传,且对应任务已达终态
(或超时,标记 timeout 由下轮补扫收敛)。
"""

from __future__ import annotations

import sqlite3
import threading
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 2

_SCHEMA = """
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS documents(
  doc_key TEXT PRIMARY KEY,        -- '{行业}:{daily|weekly|event}:{期号|storyId}'
  industry TEXT NOT NULL,
  kind TEXT NOT NULL,
  period_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  version_id TEXT,
  content_sha256 TEXT NOT NULL,
  file_name TEXT NOT NULL,
  job_id TEXT,
  job_status TEXT NOT NULL DEFAULT 'pending',
  day_key TEXT,                    -- 最近一次 replaces 所在日(节流窗口)
  day_replaces INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS removed_items(
  article_id TEXT NOT NULL,
  industry TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  handled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (article_id, industry)
);
CREATE TABLE IF NOT EXISTS sync_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL, detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_documents_industry ON documents(industry);
CREATE INDEX IF NOT EXISTS idx_sync_log_ts ON sync_log(ts);
"""


class State:
    def __init__(self, db_path: Path) -> None:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(db_path, check_same_thread=False, timeout=30)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode=WAL")        # P1-09
        self._db.execute("PRAGMA synchronous=NORMAL")
        self._db.execute("PRAGMA busy_timeout=30000")
        self._lock = threading.Lock()
        with self._db:
            self._db.executescript(_SCHEMA)
        self._migrate()

    def _migrate(self) -> None:  # P1-17:后续版本在此追加 ALTER/重建逻辑
        with self._db:
            self._db.execute(
                "INSERT INTO meta(key,value) VALUES('schema_version',?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (str(SCHEMA_VERSION),),
            )

    # ── 游标 ─────────────────────────────────────────────────

    def get_cursor(self, industry: str) -> str | None:
        row = self._db.execute("SELECT value FROM meta WHERE key=?", (f"cursor:{industry}",)).fetchone()
        return row["value"] if row else None

    def commit_batch(self, industry: str, cursor: str, docs: list[dict[str, Any]]) -> None:
        """游标与该批文档登记同事务落盘。调用前提:docs 的任务已终态或标记 timeout。"""
        with self._lock, self._db:
            self._db.execute(
                "INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (f"cursor:{industry}", cursor),
            )
            for d in docs:
                self._db.execute(
                    """INSERT INTO documents(doc_key,industry,kind,period_key,source_id,version_id,
                       content_sha256,file_name,job_id,job_status,day_key,day_replaces,updated_at)
                       VALUES(:doc_key,:industry,:kind,:period_key,:source_id,:version_id,
                       :content_sha256,:file_name,:job_id,:job_status,:day_key,:day_replaces,:updated_at)
                       ON CONFLICT(doc_key) DO UPDATE SET source_id=excluded.source_id,
                       version_id=excluded.version_id,content_sha256=excluded.content_sha256,
                       job_id=excluded.job_id,job_status=excluded.job_status,day_key=excluded.day_key,
                       day_replaces=excluded.day_replaces,updated_at=excluded.updated_at""",
                    d,
                )

    # ── 文档 ─────────────────────────────────────────────────

    def get_document(self, doc_key: str) -> dict[str, Any] | None:
        row = self._db.execute("SELECT * FROM documents WHERE doc_key=?", (doc_key,)).fetchone()
        return dict(row) if row else None

    def all_documents(self, industry: str | None = None) -> list[dict[str, Any]]:
        if industry:
            rows = self._db.execute("SELECT * FROM documents WHERE industry=?", (industry,)).fetchall()
        else:
            rows = self._db.execute("SELECT * FROM documents").fetchall()
        return [dict(r) for r in rows]

    def pending_documents(self, industry: str, statuses: tuple[str, ...]) -> list[dict[str, Any]]:
        """P1-05:任务未到终态的文档——每轮开始先补扫它们。"""
        marks = ",".join("?" for _ in statuses)
        rows = self._db.execute(
            f"SELECT * FROM documents WHERE industry=? AND job_status IN ({marks})",
            (industry, *statuses),
        ).fetchall()
        return [dict(r) for r in rows]

    def update_job(self, doc_key: str, job_id: str | None, job_status: str) -> None:
        with self._lock, self._db:
            self._db.execute(
                "UPDATE documents SET job_id=COALESCE(?,job_id), job_status=?, updated_at=datetime('now') WHERE doc_key=?",
                (job_id, job_status, doc_key),
            )

    # ── 撤回记录 ─────────────────────────────────────────────

    def record_removed(self, industry: str, changes: list[tuple[str, str]]) -> int:
        """记录 remove(article_id, changed_at)。返回新插入条数。"""
        n = 0
        with self._lock, self._db:
            for article_id, changed_at in changes:
                cur = self._db.execute(
                    "INSERT OR IGNORE INTO removed_items(article_id,industry,changed_at) VALUES(?,?,?)",
                    (article_id, industry, changed_at),
                )
                n += cur.rowcount
        return n

    def removed_ids(self, industry: str) -> set[str]:
        rows = self._db.execute("SELECT article_id FROM removed_items WHERE industry=?", (industry,)).fetchall()
        return {r["article_id"] for r in rows}

    # ── 日志 ─────────────────────────────────────────────────

    def log(self, level: str, message: str, detail: str | None = None) -> None:
        with self._lock, self._db:
            self._db.execute(
                "INSERT INTO sync_log(ts,level,message,detail) VALUES(datetime('now'),?,?,?)",
                (level, message, detail),
            )

    def prune(self, keep_days: int = 30) -> int:  # P2-06
        with self._lock, self._db:
            cur = self._db.execute(
                "DELETE FROM sync_log WHERE ts < datetime('now', ?)", (f"-{keep_days} days",)
            )
            return cur.rowcount
