"""Durable source and Wiki lifecycle; model work stays outside write transactions."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import sqlite3
import threading
import time
from uuid import uuid4

from .extraction import split_blocks
from .generator import MissingWikiModel, OpenAIWikiGenerator


def _id(prefix: str) -> str:
    return f"{prefix}_{uuid4().hex}"


class WikiError(RuntimeError):
    def __init__(self, message: str, code: str = "WIKI_ERROR"):
        super().__init__(message)
        self.code = code


class WikiService:
    def __init__(self, root: str | Path, generator=None):
        self.root = Path(root).resolve()
        self.data = self.root / ".cache" / "wiki"
        self.blobs = self.data / "blobs"
        self.blobs.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.data / "wiki.sqlite", check_same_thread=False, timeout=30)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA busy_timeout=30000")
        self.lock = threading.RLock()
        self.generator = generator or OpenAIWikiGenerator()
        self._migrate()

    def close(self):
        with self.lock:
            self.db.close()

    def _migrate(self):
        with self.db:
            self.db.executescript("""
            CREATE TABLE IF NOT EXISTS sources (
              document_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL, name TEXT NOT NULL,
              current_version TEXT NOT NULL, page_id TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS versions (
              version_id TEXT PRIMARY KEY, document_id TEXT NOT NULL, file_id TEXT NOT NULL UNIQUE,
              sha256 TEXT NOT NULL, blob_path TEXT NOT NULL, created_at REAL NOT NULL, name TEXT);
            CREATE TABLE IF NOT EXISTS jobs (
              job_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL, document_id TEXT NOT NULL,
              version_id TEXT NOT NULL, idem_key TEXT NOT NULL, status TEXT NOT NULL,
              stage TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, lease_token TEXT,
              lease_until REAL, next_retry_at REAL, error TEXT,
              UNIQUE(scope_id, idem_key));
            CREATE TABLE IF NOT EXISTS pages (
              page_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL, kind TEXT NOT NULL,
              identity_key TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
              auto_content TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
              conflicts_json TEXT NOT NULL DEFAULT '[]',
              UNIQUE(scope_id, kind, identity_key));
            CREATE TABLE IF NOT EXISTS revisions (
              page_id TEXT NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL,
              status TEXT NOT NULL, created_at REAL NOT NULL,
              PRIMARY KEY(page_id, revision));
            CREATE TABLE IF NOT EXISTS blocks (
              block_id TEXT PRIMARY KEY, version_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
              text TEXT NOT NULL, start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL,
              heading_path TEXT NOT NULL, locator_json TEXT NOT NULL DEFAULT '{}');
            CREATE TABLE IF NOT EXISTS claims (
              claim_id TEXT PRIMARY KEY, scope_id TEXT NOT NULL, document_id TEXT NOT NULL,
              version_id TEXT NOT NULL, subject TEXT NOT NULL, predicate TEXT NOT NULL,
              value TEXT NOT NULL, unit TEXT NOT NULL, period TEXT NOT NULL,
              quote TEXT NOT NULL, block_id TEXT NOT NULL, quote_start INTEGER NOT NULL,
              evidence_id TEXT NOT NULL UNIQUE);
            CREATE INDEX IF NOT EXISTS claims_scope_subject ON claims(scope_id, subject);
            CREATE TABLE IF NOT EXISTS page_evidence (
              page_id TEXT NOT NULL, revision INTEGER NOT NULL, claim_id TEXT NOT NULL,
              PRIMARY KEY(page_id, revision, claim_id));
            CREATE TABLE IF NOT EXISTS manual_overrides (
              page_id TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS folders (
              scope_id TEXT NOT NULL, path TEXT NOT NULL, created_at REAL NOT NULL,
              PRIMARY KEY(scope_id, path));
            """)
            if "name" not in {row["name"] for row in self.db.execute("PRAGMA table_info(versions)")}:
                self.db.execute("ALTER TABLE versions ADD COLUMN name TEXT")
            if "auto_content" not in {row["name"] for row in self.db.execute("PRAGMA table_info(pages)")}:
                self.db.execute("ALTER TABLE pages ADD COLUMN auto_content TEXT NOT NULL DEFAULT ''")
            if "locator_json" not in {row["name"] for row in self.db.execute("PRAGMA table_info(blocks)")}:
                self.db.execute("ALTER TABLE blocks ADD COLUMN locator_json TEXT NOT NULL DEFAULT '{}'")
            if "source_path" not in {row["name"] for row in self.db.execute("PRAGMA table_info(sources)")}:
                self.db.execute("ALTER TABLE sources ADD COLUMN source_path TEXT NOT NULL DEFAULT ''")
            self.db.execute("UPDATE sources SET source_path=name WHERE source_path=''")

    @contextmanager
    def _tx(self):
        with self.lock:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                yield
                self.db.commit()
            except BaseException:
                self.db.rollback()
                raise

    def _one(self, sql, args=()):
        return self.db.execute(sql, args).fetchone()

    def _page(self, row):
        page = {**dict(row), "conflicts": json.loads(row["conflicts_json"])}
        if row["kind"] == "document":
            job = self._one("""SELECT j.job_id,j.status,j.stage,j.error FROM sources s
              JOIN jobs j ON j.document_id=s.document_id AND j.version_id=s.current_version
              WHERE s.page_id=? ORDER BY j.rowid DESC LIMIT 1""", (row["page_id"],))
            page["processing"] = dict(job) if job else None
        return page

    def accept_upload(self, scope_id: str, name: str, content: bytes, *, idempotency_key: str,
                      replaces_file_id: str | None = None, file_id: str | None = None,
                      source_path: str | None = None) -> dict:
        if not scope_id or not name or not idempotency_key or not isinstance(content, bytes):
            raise WikiError("scope, name, idempotency key and bytes required", "WIKI_INPUT_INVALID")
        if Path(name).name != name or name.startswith("."):
            raise WikiError("unsafe filename", "WIKI_INPUT_INVALID")
        source_path = (source_path or name).replace("\\", "/")
        path_parts = PurePosixPath(source_path).parts
        if (not path_parts or PurePosixPath(source_path).is_absolute()
                or any(part in ("", ".", "..") or ":" in part for part in path_parts)):
            raise WikiError("unsafe source path", "WIKI_INPUT_INVALID")
        content_hash = hashlib.sha256(content).hexdigest()
        with self.lock:
            previous = self._one("SELECT * FROM jobs WHERE scope_id=? AND idem_key=?", (scope_id, idempotency_key))
            if previous:
                version = self._one("SELECT * FROM versions WHERE version_id=?", (previous["version_id"],))
                source = self._one("SELECT * FROM sources WHERE document_id=?", (previous["document_id"],))
                if version["sha256"] != content_hash or (version["name"] or source["name"]) != name:
                    raise WikiError("Idempotency-Key reused for different content", "WIKI_IDEMPOTENCY_CONFLICT")
                return self._receipt(previous, source, version)
            prior = None
            if replaces_file_id:
                prior = self._one("SELECT s.* FROM versions v JOIN sources s ON s.document_id=v.document_id WHERE v.file_id=? AND s.scope_id=? AND s.deleted=0", (replaces_file_id, scope_id))
                if prior is None:
                    raise WikiError("replacement source unavailable", "WIKI_SOURCE_UNAVAILABLE")
            document_id = prior["document_id"] if prior else _id("d")
            page_id = prior["page_id"] if prior else _id("p")
            version_id = _id("v")
            file_id = file_id or _id("f")
            job_id = _id("j")
            blob = self.blobs / (version_id + Path(name).suffix.lower())
            temp = self.blobs / (version_id + ".tmp")
            with open(temp, "xb") as f:
                f.write(content)
                f.flush()
                os.fsync(f.fileno())
            temp.replace(blob)
            try:
                with self._tx():
                    if prior:
                        self.db.execute("UPDATE sources SET name=?,source_path=?,current_version=? WHERE document_id=? AND current_version=?", (name, source_path, version_id, document_id, prior["current_version"]))
                        self.db.execute("UPDATE pages SET status='building',content='',auto_content='',conflicts_json='[]' WHERE page_id=?", (page_id,))
                        subjects = {r["subject"] for r in self.db.execute("SELECT DISTINCT subject FROM claims WHERE document_id=?", (document_id,))}
                        for subject in subjects:
                            self._refresh_entity(scope_id, subject)
                    else:
                        self.db.execute("INSERT INTO sources(document_id,scope_id,name,current_version,page_id,deleted,source_path) VALUES(?,?,?,?,?,0,?)", (document_id, scope_id, name, version_id, page_id, source_path))
                        self.db.execute("INSERT INTO pages(page_id,scope_id,kind,identity_key,title,status) VALUES(?,?,?,?,?,?)", (page_id, scope_id, "document", document_id, name, "building"))
                    self.db.execute("INSERT INTO versions(version_id,document_id,file_id,sha256,blob_path,created_at,name) VALUES(?,?,?,?,?,?,?)", (version_id, document_id, file_id, content_hash, str(blob), time.time(), name))
                    self.db.execute("INSERT INTO jobs(job_id,scope_id,document_id,version_id,idem_key,status,stage) VALUES(?,?,?,?,?,'queued','parse')", (job_id, scope_id, document_id, version_id, idempotency_key))
            except BaseException:
                blob.unlink(missing_ok=True)
                raise
            return self._receipt(self._one("SELECT * FROM jobs WHERE job_id=?", (job_id,)), self._one("SELECT * FROM sources WHERE document_id=?", (document_id,)), self._one("SELECT * FROM versions WHERE version_id=?", (version_id,)))

    def _receipt(self, job, source, version):
        return {"file_id": version["file_id"], "name": version["name"] or source["name"],
                "size_bytes": Path(version["blob_path"]).stat().st_size,
                "sha256": version["sha256"],
                "upload_time": datetime.fromtimestamp(version["created_at"], timezone.utc).isoformat(),
                "collection": source["scope_id"], "document_id": source["document_id"],
                "source_path": source["source_path"],
                "source_version": version["version_id"],
                "processing": {"job_id": job["job_id"], "status": job["status"]},
                "wiki": {"page_id": source["page_id"], "status": "building" if job["status"] not in ("succeeded", "partial") else "published", "auto_publish": True}}

    def read_source(self, version_id: str) -> bytes:
        with self.lock:
            version = self._one("SELECT blob_path FROM versions WHERE version_id=?", (version_id,))
            if not version:
                raise WikiError("source not found", "WIKI_SOURCE_UNAVAILABLE")
            return Path(version["blob_path"]).read_bytes()

    def lookup_receipt(self, scope_id: str, key: str, name: str, content: bytes) -> dict | None:
        with self.lock:
            job = self._one("SELECT * FROM jobs WHERE scope_id=? AND idem_key=?", (scope_id, key))
            if not job:
                return None
            source = self._one("SELECT * FROM sources WHERE document_id=?", (job["document_id"],))
            version = self._one("SELECT * FROM versions WHERE version_id=?", (job["version_id"],))
            if (version["name"] or source["name"]) != name or version["sha256"] != hashlib.sha256(content).hexdigest():
                raise WikiError("Idempotency-Key reused for different content", "WIKI_IDEMPOTENCY_CONFLICT")
            return self._receipt(job, source, version)

    def validate_replacement(self, scope_id: str, file_id: str):
        with self.lock:
            row = self._one("SELECT s.* FROM versions v JOIN sources s ON s.document_id=v.document_id WHERE v.file_id=? AND s.scope_id=? AND s.deleted=0", (file_id, scope_id))
            if row is None:
                raise WikiError("replacement source unavailable", "WIKI_SOURCE_UNAVAILABLE")
            return dict(row)

    def get_page(self, scope_id, page_id):
        with self.lock:
            row = self._one("SELECT * FROM pages WHERE scope_id=? AND page_id=?", (scope_id, page_id))
            if not row:
                raise WikiError("page not found", "WIKI_PAGE_NOT_FOUND")
            return self._page(row)

    def patch_page(self, scope_id: str, page_id: str, *, if_match: int, protected_content: str) -> dict:
        if not isinstance(protected_content, str) or len(protected_content) > 20000:
            raise WikiError("protected content exceeds limit", "WIKI_INPUT_INVALID")
        with self._tx():
            page = self._one("SELECT * FROM pages WHERE scope_id=? AND page_id=?", (scope_id, page_id))
            if not page:
                raise WikiError("page not found", "WIKI_PAGE_NOT_FOUND")
            if page["status"] != "published" or page["revision"] != if_match:
                raise WikiError("page revision changed", "WIKI_REVISION_CONFLICT")
            self.db.execute("INSERT OR REPLACE INTO manual_overrides VALUES(?,?,?)", (page_id, protected_content, time.time()))
            claims = self.db.execute("""SELECT c.* FROM page_evidence pe JOIN claims c ON c.claim_id=pe.claim_id
              WHERE pe.page_id=? AND pe.revision=?""", (page_id, if_match)).fetchall()
            self._update_page(page_id, page["auto_content"] or page["content"], list(claims), json.loads(page["conflicts_json"]))
        return self.get_page(scope_id, page_id)

    def list_pages(self, scope_id, limit=100, offset=0):
        with self.lock:
            return [self._page(r) for r in self.db.execute("SELECT * FROM pages WHERE scope_id=? ORDER BY title,page_id LIMIT ? OFFSET ?", (scope_id, min(limit, 100), offset)).fetchall()]

    def create_folder(self, scope_id: str, path: str) -> dict:
        """Persist an empty folder without creating a project or source document."""
        normalized = path.replace("\\", "/").strip() if isinstance(path, str) else ""
        parts = normalized.split("/")
        if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}", scope_id) or
                not normalized or len(parts) > 12 or
                any(not part or part in (".", "..") or part.startswith(".") or
                    ":" in part or "\x00" in part or len(part) > 128 for part in parts)):
            raise WikiError("invalid folder path", "WIKI_INPUT_INVALID")
        with self._tx():
            for index in range(1, len(parts) + 1):
                self.db.execute("INSERT OR IGNORE INTO folders(scope_id,path,created_at) VALUES(?,?,?)",
                                (scope_id, "/".join(parts[:index]), time.time()))
        return {"collection": scope_id, "path": normalized}

    def clear_folders(self, scope_id: str) -> None:
        with self._tx():
            self.db.execute("DELETE FROM folders WHERE scope_id=?", (scope_id,))

    def get_structure(self, scope_id: str) -> dict:
        """Current file outline and evidence-backed Wiki links for one collection."""
        with self.lock:
            source_rows = self.db.execute("""SELECT s.document_id,s.name,s.source_path,s.current_version,s.page_id,
                p.status,p.revision,v.created_at,v.file_id FROM sources s JOIN pages p ON p.page_id=s.page_id
                JOIN versions v ON v.version_id=s.current_version
                WHERE s.scope_id=? AND s.deleted=0 ORDER BY s.source_path,s.document_id""", (scope_id,)).fetchall()
            documents = [{"document_id": row["document_id"], "page_id": row["page_id"], "file_id": row["file_id"],
                          "title": row["name"], "path": row["source_path"] or row["name"],
                          "source_version": row["current_version"], "uploaded_at": row["created_at"],
                          "status": row["status"],
                          "revision": row["revision"], "sections": [], "topic_ids": [],
                          "evidence_count": 0} for row in source_rows]
            folder_paths = {row["path"] for row in self.db.execute(
                "SELECT path FROM folders WHERE scope_id=?", (scope_id,))}
            for doc in documents:
                parts = doc["path"].replace("\\", "/").split("/")
                folder_paths.update("/".join(parts[:index]) for index in range(1, len(parts)))
            docs_by_id = {doc["document_id"]: doc for doc in documents}
            docs_by_version = {doc["source_version"]: doc for doc in documents}
            section_maps: dict[str, dict[tuple[str, ...], dict]] = {doc["document_id"]: {} for doc in documents}
            for block in self.db.execute("""SELECT b.version_id,b.heading_path FROM blocks b
                JOIN sources s ON s.current_version=b.version_id AND s.deleted=0
                WHERE s.scope_id=? ORDER BY b.ordinal""", (scope_id,)):
                doc = docs_by_version.get(block["version_id"])
                if doc is None:
                    continue
                headings = tuple(json.loads(block["heading_path"]))
                if headings:
                    section_maps[doc["document_id"]].setdefault(headings, {"path": list(headings), "evidence_count": 0})

            topic_rows = self.db.execute("""SELECT page_id,title,status,revision,conflicts_json,identity_key
                FROM pages WHERE scope_id=? AND kind='entity' AND status='published'""", (scope_id,)).fetchall()
            topics_by_subject = {row["identity_key"]: {"page_id": row["page_id"], "title": row["title"],
                "status": row["status"], "revision": row["revision"],
                "conflict_count": len(json.loads(row["conflicts_json"])),
                "document_count": 0, "evidence_count": 0} for row in topic_rows}
            edges_by_pair: dict[tuple[str, str], dict] = {}
            for claim in self.db.execute("""SELECT c.document_id,c.subject,b.heading_path FROM claims c
                JOIN sources s ON s.document_id=c.document_id AND s.current_version=c.version_id AND s.deleted=0
                JOIN blocks b ON b.block_id=c.block_id WHERE s.scope_id=?""", (scope_id,)):
                doc = docs_by_id.get(claim["document_id"])
                topic = topics_by_subject.get(claim["subject"])
                if doc is None or topic is None:
                    continue
                key = (doc["page_id"], topic["page_id"])
                edge = edges_by_pair.setdefault(key, {"source": key[0], "target": key[1], "evidence_count": 0})
                edge["evidence_count"] += 1
                doc["evidence_count"] += 1
                topic["evidence_count"] += 1
                if topic["page_id"] not in doc["topic_ids"]:
                    doc["topic_ids"].append(topic["page_id"])
                headings = tuple(json.loads(claim["heading_path"]))
                section = section_maps[doc["document_id"]].get(headings)
                if section is not None:
                    section["evidence_count"] += 1

            for doc in documents:
                doc["sections"] = list(section_maps[doc["document_id"]].values())
            for edge in edges_by_pair.values():
                next(topic for topic in topics_by_subject.values() if topic["page_id"] == edge["target"])["document_count"] += 1
            topics = sorted((topic for topic in topics_by_subject.values() if topic["document_count"]),
                            key=lambda topic: (-topic["document_count"], -topic["evidence_count"], topic["title"]))
            return {"collection": scope_id, "folders": sorted(folder_paths), "documents": documents, "topics": topics,
                    "edges": sorted(edges_by_pair.values(), key=lambda edge: (edge["source"], edge["target"]))}

    def get_revisions(self, scope_id, page_id):
        self.get_page(scope_id, page_id)
        with self.lock:
            return [dict(r) for r in self.db.execute("SELECT * FROM revisions WHERE page_id=? ORDER BY revision DESC", (page_id,)).fetchall()]

    def get_job(self, scope_id, job_id):
        with self.lock:
            job = self._one("SELECT * FROM jobs WHERE scope_id=? AND job_id=?", (scope_id, job_id))
            if not job:
                raise WikiError("job not found", "WIKI_JOB_NOT_FOUND")
            return dict(job)

    def retry_job(self, scope_id: str, job_id: str) -> dict:
        with self._tx():
            row = self._one("""SELECT j.status,j.version_id,s.current_version,s.deleted FROM jobs j
              JOIN sources s ON s.document_id=j.document_id AND s.scope_id=j.scope_id
              WHERE j.scope_id=? AND j.job_id=?""", (scope_id, job_id))
            if row is None or row["deleted"] or row["version_id"] != row["current_version"]:
                raise WikiError("current job not found", "WIKI_JOB_NOT_FOUND")
            if row["status"] != "failed":
                raise WikiError("only failed jobs can be retried", "WIKI_JOB_CONFLICT")
            self.db.execute("""UPDATE jobs SET status='queued',stage='parse',attempts=0,
              error=NULL,lease_token=NULL,lease_until=NULL,next_retry_at=NULL WHERE job_id=?""", (job_id,))
        return self.get_job(scope_id, job_id)

    def get_evidence(self, scope_id, page_id):
        page = self.get_page(scope_id, page_id)
        if page["status"] not in ("published", "partial"):
            return []
        with self.lock:
            sql = """SELECT c.*, s.name AS source_name, b.start_offset,b.heading_path,b.locator_json FROM page_evidence pe
              JOIN claims c ON c.claim_id=pe.claim_id JOIN blocks b ON b.block_id=c.block_id
              JOIN sources s ON s.document_id=c.document_id AND s.current_version=c.version_id AND s.deleted=0
              WHERE pe.page_id=? AND pe.revision=? AND s.scope_id=? ORDER BY c.subject,c.predicate,c.value"""
            return [dict(r) | {"source_version": r["version_id"], "locator": json.loads(r["locator_json"]),
                               "quote_end": r["quote_start"] + len(r["quote"])}
                    for r in self.db.execute(sql, (page_id, page["revision"], scope_id)).fetchall()]

    def get_current_original(self, scope_id: str, version_id: str) -> tuple[Path, str]:
        with self.lock:
            row = self._one("""SELECT v.blob_path,s.name FROM versions v JOIN sources s
              ON s.document_id=v.document_id AND s.current_version=v.version_id
              WHERE v.version_id=? AND s.scope_id=? AND s.deleted=0""", (version_id, scope_id))
            if not row:
                raise WikiError("source not found", "WIKI_SOURCE_NOT_FOUND")
            path = Path(row["blob_path"]).resolve()
            if not path.is_relative_to(self.blobs.resolve()) or not path.is_file():
                raise WikiError("source blob unavailable", "WIKI_SOURCE_NOT_FOUND")
            return path, row["name"]

    def preview_source(self, scope_id: str, version_id: str) -> dict:
        """Read a bounded text preview of the current, visible original."""
        path, name = self.get_current_original(scope_id, version_id)
        max_chars = max(1000, min(200000, int(os.getenv("SIRCHMUNK_WIKI_PREVIEW_MAX_CHARS", "50000"))))
        with self.lock:
            rows = self.db.execute("SELECT text FROM blocks WHERE version_id=? ORDER BY ordinal", (version_id,)).fetchall()
        if rows:
            content = "\n\n".join(row["text"] for row in rows)
        else:
            extracted = self._parse(version_id, name)
            content = extracted.content if hasattr(extracted, "content") else extracted
        content = content or ""
        return {"name": name, "source_version": version_id, "content": content[:max_chars],
                "truncated": len(content) > max_chars, "size_bytes": path.stat().st_size}

    def _parse(self, version, name):
        content = self.read_source(version)
        suffix = Path(name).suffix.lower()
        if suffix not in {".md", ".txt", ".csv", ".json", ".yaml", ".yml", ".html", ".xml", ".log"}:
            from types import SimpleNamespace
            with self.lock:
                row = self._one("SELECT blob_path FROM versions WHERE version_id=?", (version,))
            source_path = Path(row["blob_path"])
            if suffix == ".docx":
                from docx import Document
                doc = Document(source_path)
                parts = [f"# Paragraph {index}\n{paragraph.text}" for index, paragraph in enumerate(doc.paragraphs, 1) if paragraph.text.strip()]
                for table_index, table in enumerate(doc.tables, 1):
                    for row_index, row in enumerate(table.rows, 1):
                        parts.append(f"# Table {table_index} Row {row_index}\n" + " | ".join(f"Column {column_index}: {cell.text}" for column_index, cell in enumerate(row.cells, 1)))
                return SimpleNamespace(content="\n\n".join(parts))
            if suffix in {".xlsx", ".xlsm"}:
                from openpyxl import load_workbook
                book = load_workbook(source_path, read_only=True, data_only=False)
                try:
                    lines = []
                    for sheet in book:
                        lines.append(f"# Sheet {sheet.title}")
                        for row in sheet:
                            cells = [f"{cell.coordinate}: {cell.value}" for cell in row if cell.value is not None]
                            if cells:
                                lines.append(f"## Row {row[0].row}\n" + " | ".join(cells))
                    return SimpleNamespace(content="\n".join(lines))
                finally:
                    book.close()
            if suffix == ".pptx":
                from pptx import Presentation
                deck = Presentation(source_path)
                lines = []
                for number, slide in enumerate(deck.slides, 1):
                    lines.append(f"# Slide {number}")
                    lines.extend(f"## Shape {index}\n{shape.text}" for index, shape in enumerate(slide.shapes, 1) if shape.has_text_frame and shape.text.strip())
                return SimpleNamespace(content="\n".join(lines))
            if suffix == ".pdf":
                import fitz
                pdf = fitz.open(source_path)
                try:
                    return SimpleNamespace(content="\n".join(f"# Page {n + 1}\n{page.get_text()}" for n, page in enumerate(pdf)))
                finally:
                    pdf.close()
            from sirchmunk.utils.document_extractor import DocumentExtractor
            return DocumentExtractor.extract(source_path, DocumentExtractor.ENHANCED)
        return content.decode("utf-8-sig")

    async def process_one(self) -> bool:
        token = _id("lease")
        with self._tx():
            now = time.time()
            available = getattr(self.generator, "available", lambda: False)()
            row = self._one("""SELECT * FROM jobs WHERE
              (status IN ('queued','retry_wait') AND (next_retry_at IS NULL OR next_retry_at<=?))
              OR (status='running' AND lease_until<=?)
              OR (status='blocked_config' AND ?)
              ORDER BY rowid LIMIT 1""", (now, now, int(available)))
            if not row:
                return False
            job = dict(row)
            self.db.execute("UPDATE jobs SET status='running',stage='parse',lease_token=?,lease_until=?,attempts=attempts+1 WHERE job_id=?", (token, now+600, job["job_id"]))
        try:
            source = self._one("SELECT * FROM sources WHERE document_id=?", (job["document_id"],))
            if not source or source["deleted"] or source["current_version"] != job["version_id"]:
                self._finish_job(job["job_id"], token, "superseded", "source changed")
                return True
            content = await asyncio.to_thread(self._parse, job["version_id"], source["name"])
            if asyncio.iscoroutine(content):
                content = await content
            if not isinstance(content, str):
                content = content.content
            if not content.strip():
                raise WikiError("no extractable text", "WIKI_NO_TEXT")
            blocks = split_blocks(content, job["version_id"])
            if not blocks:
                raise WikiError("no structural blocks", "WIKI_NO_TEXT")
            generated = await self.generator.generate(blocks)
            accepted, rejected = self._validate_generated(generated, blocks)
            if rejected and not accepted:
                raise WikiError(f"no verifiable claims; {len(rejected)} rejected ({rejected[0]})", "WIKI_EVIDENCE_INVALID")
            self._publish(job, token, source, blocks, {**generated, "claims": accepted}, rejected_count=len(rejected))
        except MissingWikiModel as exc:
            self._finish_job(job["job_id"], token, "blocked_config", str(exc))
        except (TimeoutError, ConnectionError, OSError) as exc:
            attempts = job["attempts"] + 1
            max_attempts = max(1, int(os.getenv("SIRCHMUNK_WIKI_MAX_ATTEMPTS", "3")))
            if attempts >= max_attempts:
                self._finish_job(job["job_id"], token, "failed", str(exc)[:500])
            else:
                delay = min(300, float(os.getenv("SIRCHMUNK_WIKI_RETRY_SECONDS", "5")) * 2 ** (attempts - 1))
                with self._tx():
                    self.db.execute("UPDATE jobs SET status='retry_wait',next_retry_at=?,error=?,lease_token=NULL,lease_until=NULL WHERE job_id=? AND lease_token=?", (time.time() + delay, str(exc)[:500], job["job_id"], token))
        except Exception as exc:
            self._finish_job(job["job_id"], token, "failed", str(exc)[:500])
        return True

    def run_pending(self, limit=100) -> int:
        processed = 0
        for _ in range(limit):
            if not asyncio.run(self.process_one()):
                break
            processed += 1
        return processed

    def _finish_job(self, job_id, token, status, error):
        with self._tx():
            self.db.execute("UPDATE jobs SET status=?,error=?,lease_token=NULL,lease_until=NULL WHERE job_id=? AND lease_token=?", (status, error, job_id, token))

    @staticmethod
    def _validate_generated(generated, blocks):
        if not isinstance(generated, dict):
            raise WikiError("generation is not an object", "WIKI_OUTPUT_INVALID")
        if not isinstance(generated.get("claims", []), list):
            raise WikiError("claims are not a list", "WIKI_OUTPUT_INVALID")
        by_id = {b["block_id"]: b for b in blocks}
        accepted, rejected = [], []
        for claim in generated.get("claims", []):
            if not isinstance(claim, dict) or not isinstance(claim.get("block_id"), str):
                rejected.append("claim has no source block")
                continue
            block = by_id.get(claim["block_id"])
            quote = str(claim.get("quote", "")).strip()
            value = str(claim.get("value", "")).strip()
            if not block or not quote or quote not in block["text"] or not value or value not in quote:
                rejected.append("claim has no matching source quote")
                continue
            period = str(claim.get("period", "")).strip()
            if period and period not in quote:
                rejected.append("claim period unsupported")
                continue
            subject = str(claim.get("subject", "")).strip()
            predicate = str(claim.get("predicate", "")).strip()
            unit = str(claim.get("unit", "")).strip()
            if not subject or not predicate:
                rejected.append("claim identity missing")
                continue
            if len(quote) > 1000 or subject not in quote or predicate not in quote or (unit and unit not in quote):
                rejected.append("claim fields unsupported by source quote")
                continue
            accepted.append({"block_id": claim["block_id"], "quote": quote, "value": value,
                             "period": period, "subject": subject, "predicate": predicate, "unit": unit})
        return accepted, rejected

    def _publish(self, job, token, source, blocks, generated, *, rejected_count=0):
        with self._tx():
            fresh = self._one("SELECT * FROM sources WHERE document_id=?", (job["document_id"],))
            lease = self._one("SELECT * FROM jobs WHERE job_id=?", (job["job_id"],))
            if not fresh or fresh["deleted"] or fresh["current_version"] != job["version_id"] or lease["lease_token"] != token or lease["lease_until"] <= time.time():
                raise WikiError("source or lease changed", "WIKI_SOURCE_STALE")
            for block in blocks:
                locator = self._locator(source["name"], block)
                self.db.execute("INSERT OR IGNORE INTO blocks(block_id,version_id,ordinal,text,start_offset,end_offset,heading_path,locator_json) VALUES(?,?,?,?,?,?,?,?)", (block["block_id"], job["version_id"], block["ordinal"], block["text"], block["start"], block["end"], json.dumps(block["heading_path"], ensure_ascii=False), json.dumps(locator, ensure_ascii=False)))
            old_ids = [r["claim_id"] for r in self.db.execute("SELECT claim_id FROM claims WHERE scope_id=? AND document_id=?", (job["scope_id"], job["document_id"]))]
            # Keep old claims: historical revisions still point to their evidence.
            for claim in generated.get("claims", []):
                block = next(b for b in blocks if b["block_id"] == claim["block_id"])
                claim_id = _id("c")
                quote = claim["quote"].strip()
                self.db.execute("INSERT INTO claims VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                    claim_id, job["scope_id"], job["document_id"], job["version_id"],
                    claim["subject"].strip(), claim["predicate"].strip(), str(claim["value"]).strip(),
                    str(claim.get("unit", "")).strip(), str(claim.get("period", "")).strip(), quote,
                    claim["block_id"], block["start"] + block["text"].index(quote), _id("e")))
            doc_claims = self.db.execute("SELECT * FROM claims WHERE document_id=? AND version_id=?", (job["document_id"], job["version_id"])).fetchall()
            doc_content = "# " + source["name"] + "\n\n" + "\n".join(self._claim_line(c) for c in doc_claims)
            self._update_page(source["page_id"], doc_content, list(doc_claims), [])
            affected = {c["subject"] for c in doc_claims}
            if old_ids:
                # Re-render any entity losing this document's previous claims.
                affected.update(r["subject"] for r in self.db.execute("SELECT DISTINCT p.identity_key AS subject FROM pages p JOIN page_evidence pe ON pe.page_id=p.page_id WHERE p.scope_id=? AND p.kind='entity' AND pe.claim_id IN ({})".format(",".join("?" for _ in old_ids)), (job["scope_id"], *old_ids)).fetchall())
            for subject in affected:
                rows = self.db.execute("""SELECT c.* FROM claims c JOIN sources s ON s.document_id=c.document_id AND s.current_version=c.version_id AND s.deleted=0
                  WHERE c.scope_id=? AND c.subject=? ORDER BY c.period,c.predicate,c.value""", (job["scope_id"], subject)).fetchall()
                page = self._one("SELECT * FROM pages WHERE scope_id=? AND kind='entity' AND identity_key=?", (job["scope_id"], subject))
                page_id = page["page_id"] if page else _id("p")
                if not page:
                    self.db.execute("INSERT INTO pages(page_id,scope_id,kind,identity_key,title,status) VALUES(?,?,?,?,?,'building')", (page_id, job["scope_id"], "entity", subject, subject))
                conflicts = self._conflicts(rows)
                content = "# " + subject + "\n\n" + "\n".join(self._claim_line(c) for c in rows)
                if conflicts:
                    content += "\n\n## 来源冲突\n" + "\n".join(f"- {item['predicate']}（{item['period']}）：" + "；".join(item["values"]) for item in conflicts)
                self._update_page(page_id, content, list(rows), conflicts)
            status = "partial" if rejected_count else "succeeded"
            warning = f"{rejected_count} unverified claim(s) omitted; verified claims published" if rejected_count else None
            self.db.execute("UPDATE jobs SET status=?,stage='done',lease_token=NULL,lease_until=NULL,error=? WHERE job_id=? AND lease_token=?", (status, warning, job["job_id"], token))

    @staticmethod
    def _claim_line(row):
        return f"- {row['subject']} {row['period']} {row['predicate']}：{row['value']}{row['unit']}。原文：{row['quote']}"

    @staticmethod
    def _locator(name: str, block: dict) -> dict:
        suffix = Path(name).suffix.lower()
        headings = block["heading_path"]
        if suffix == ".pdf":
            match = next((re.fullmatch(r"Page (\d+)", item) for item in headings if re.fullmatch(r"Page (\d+)", item)), None)
            return {"page": int(match.group(1))} if match else {"available": False}
        if suffix == ".docx":
            for heading in headings:
                match = re.fullmatch(r"Paragraph (\d+)", heading)
                if match:
                    return {"paragraph": int(match.group(1))}
                match = re.fullmatch(r"Table (\d+) Row (\d+)", heading)
                if match:
                    return {"table": int(match.group(1)), "row": int(match.group(2))}
        if suffix in {".xlsx", ".xlsm"}:
            sheet = next((item[6:] for item in headings if item.startswith("Sheet ")), None)
            row = next((int(item[4:]) for item in headings if re.fullmatch(r"Row \d+", item)), None)
            if sheet and row:
                cells = re.findall(r"(?<![A-Za-z0-9_])([A-Z]{1,3}[1-9][0-9]*):", block["text"])
                locator = {"sheet": sheet, "row": row}
                if cells:
                    locator["range"] = f"{cells[0]}:{cells[-1]}"
                return locator
            return {"available": False}
        if suffix == ".pptx":
            slide = next((int(item[6:]) for item in headings if re.fullmatch(r"Slide \d+", item)), None)
            shape = next((int(item[6:]) for item in headings if re.fullmatch(r"Shape \d+", item)), None)
            return {"slide": slide, "shape": shape} if slide else {"available": False}
        return {"start": block["start"], "end": block["end"], "coordinate": "normalized_text"}

    @staticmethod
    def _conflicts(rows):
        grouped = {}
        for row in rows:
            grouped.setdefault((row["subject"], row["predicate"], row["period"], row["unit"]), []).append(row)
        conflicts = []
        for key, claims in grouped.items():
            values = sorted({str(claim["value"]) for claim in claims})
            if len(values) < 2:
                continue
            identity = json.dumps(key, ensure_ascii=False)
            conflicts.append({"conflict_id": "cf_" + hashlib.sha256(identity.encode()).hexdigest()[:24],
                              "subject": key[0], "predicate": key[1], "period": key[2], "unit": key[3],
                              "status": "suspected", "values": values,
                              "branches": [{"value": row["value"], "claim_id": row["claim_id"],
                                            "evidence_id": row["evidence_id"], "document_id": row["document_id"],
                                            "source_version": row["version_id"]} for row in claims]})
        return conflicts

    def _update_page(self, page_id, content, claims, conflicts):
        page = self._one("SELECT * FROM pages WHERE page_id=?", (page_id,))
        revision = page["revision"] + 1
        override = self._one("SELECT content FROM manual_overrides WHERE page_id=?", (page_id,))
        published_content = content + ("\n\n## 人工保护内容\n" + override["content"] if override and override["content"] else "")
        self.db.execute("UPDATE pages SET content=?,auto_content=?,status='published',revision=?,conflicts_json=? WHERE page_id=?", (published_content, content, revision, json.dumps(conflicts, ensure_ascii=False), page_id))
        self.db.execute("INSERT INTO revisions VALUES(?,?,?,?,?)", (page_id, revision, published_content, "published", time.time()))
        for claim in claims:
            self.db.execute("INSERT INTO page_evidence VALUES(?,?,?)", (page_id, revision, claim["claim_id"]))

    def _refresh_entity(self, scope_id: str, subject: str):
        page = self._one("SELECT * FROM pages WHERE scope_id=? AND kind='entity' AND identity_key=?", (scope_id, subject))
        if page is None:
            return
        remaining = self.db.execute("""SELECT c.* FROM claims c JOIN sources s ON s.document_id=c.document_id
          AND s.current_version=c.version_id AND s.deleted=0 WHERE c.scope_id=? AND c.subject=?""", (scope_id, subject)).fetchall()
        if not remaining:
            self.db.execute("UPDATE pages SET status='archived',content='',auto_content='',conflicts_json='[]' WHERE page_id=?", (page["page_id"],))
            return
        content = "# " + subject + "\n\n" + "\n".join(self._claim_line(c) for c in remaining)
        self._update_page(page["page_id"], content, list(remaining), self._conflicts(remaining))

    def retrieve_hints(self, scope_id: str, query: str, limit: int = 8) -> dict:
        terms = [w.casefold() for w in re.findall(r"[A-Za-z0-9_]+|[\u3400-\u9fff]{2,}", query)]
        grams = [term[i:i + 2] for term in terms for i in range(len(term) - 1)]
        search_terms = grams or terms
        with self.lock:
            pages = self.db.execute("SELECT * FROM pages WHERE scope_id=? AND status='published' ORDER BY kind,title LIMIT 500", (scope_id,)).fetchall()
            selected = []
            for page in pages:
                haystack = (page["title"] + " " + page["content"]).casefold()
                if search_terms and sum(term in haystack for term in search_terms) >= min(2, len(search_terms)):
                    refs = self.get_evidence(scope_id, page["page_id"])
                    if refs:
                        selected.append({"page_id": page["page_id"], "revision": page["revision"], "title": page["title"], "content": page["content"][:2500], "evidence": refs, "conflicts": json.loads(page["conflicts_json"]), "score": sum(term in haystack for term in search_terms)})
            selected.sort(key=lambda p: (-p["score"], p["page_id"]))
            selected = selected[:limit]
            return {"pages": selected, "document_ids": sorted({r["document_id"] for p in selected for r in p["evidence"]}), "evidence_ids": [r["evidence_id"] for p in selected for r in p["evidence"]], "conflicts": [c for p in selected for c in p["conflicts"]]}

    def retrieve_hints_for_paths(self, paths: list[str], query: str, limit: int = 8) -> dict:
        """Return current original files allowed by the caller's validated path scope."""
        upload_root = (self.root / "uploads").resolve()
        requested = [Path(path).resolve() for path in paths]
        file_paths, keywords, pages = [], [], []
        if not upload_root.is_dir() or not requested:
            return {"file_paths": [], "keywords": [], "pages": []}
        for collection_dir in upload_root.iterdir():
            if not collection_dir.is_dir():
                continue
            scope = collection_dir.name
            hints = self.retrieve_hints(scope, query, limit=limit)
            if not hints["document_ids"]:
                continue
            manifest = collection_dir / ".manifest.json"
            try:
                entries = {item["file_id"]: item["name"] for item in json.loads(manifest.read_text(encoding="utf-8"))}
            except (OSError, ValueError, KeyError, TypeError):
                continue
            with self.lock:
                for document_id in hints["document_ids"]:
                    row = self._one("""SELECT v.file_id FROM sources s JOIN versions v ON v.version_id=s.current_version
                      WHERE s.document_id=? AND s.scope_id=? AND s.deleted=0""", (document_id, scope))
                    if not row or row["file_id"] not in entries:
                        continue
                    original = (collection_dir / entries[row["file_id"]]).resolve()
                    if not original.is_file() or not original.is_relative_to(collection_dir.resolve()):
                        continue
                    if any(original == path or original.is_relative_to(path) for path in requested):
                        file_paths.append(str(original))
                        for page in hints["pages"]:
                            for ref in page["evidence"]:
                                if ref["document_id"] == document_id:
                                    pages.append({"page_id": page["page_id"], "revision": page["revision"],
                                                  "evidence_id": ref["evidence_id"],
                                                  "source_version": ref["version_id"],
                                                  "file": str(original), "quote": ref["quote"]})
                                    keywords.extend((ref["subject"], ref["predicate"]))
        return {"file_paths": list(dict.fromkeys(file_paths))[:limit],
                "keywords": list(dict.fromkeys(keywords))[:limit], "pages": pages[:limit]}

    def delete_file(self, scope_id: str, file_id: str) -> bool:
        with self._tx():
            row = self._one("SELECT s.* FROM versions v JOIN sources s ON s.document_id=v.document_id WHERE v.file_id=? AND s.scope_id=?", (file_id, scope_id))
            if row is None:
                return False
            if row["deleted"]:
                return True
            self.db.execute("UPDATE sources SET deleted=1 WHERE document_id=?", (row["document_id"],))
            self.db.execute("UPDATE pages SET status='archived',content='',auto_content='' WHERE page_id=?", (row["page_id"],))
            self.db.execute("UPDATE jobs SET status='superseded',lease_token=NULL,lease_until=NULL WHERE document_id=? AND status IN ('queued','running','retry_wait','blocked_config')", (row["document_id"],))
            old_claims = self.db.execute("SELECT claim_id,subject FROM claims WHERE document_id=?", (row["document_id"],)).fetchall()
            for subject in {c["subject"] for c in old_claims}:
                self._refresh_entity(scope_id, subject)
            return True
