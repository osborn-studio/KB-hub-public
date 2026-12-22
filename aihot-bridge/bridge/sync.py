"""Sync current events and native editions into versioned Knowhub files.

Both CLI modes reconcile native reports; the ledger is used for removal tracking,
not for composing a competing daily. A successful upload is persisted with job
state for rescan; unchanged bytes do not create a version.
"""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass
from datetime import date
from typing import Any

from .aihot_client import AihotClient
from .config import Config, Industry, NONTERMINAL_JOB_STATUSES
from .knowhub_client import KnowhubClient, KnowhubError
from .render_docx import render_native_report, render_event, today_in
from .state import State

log = logging.getLogger("bridge.sync")
MAX_EVENT_REPORTS = 40


def _sha16(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()[:16]


@dataclass
class RoundReport:
    industry: str
    mode: str
    changes: int
    removed_new: int
    uploaded: int
    skipped: int
    rescan_ok: int
    bootstrapped: bool


class IndustrySync:
    def __init__(self, cfg: Config, ind: Industry, aihot: AihotClient, kh: KnowhubClient, state: State) -> None:
        self.cfg, self.ind, self.aihot, self.kh, self.state = cfg, ind, aihot, kh, state

    # ── 主流程 ───────────────────────────────────────────────

    def run(self, mode: str = "edition") -> RoundReport:
        today = today_in(self.cfg.tz)
        self.kh.login()
        library_id = self.kh.find_library(self.ind.library_name)
        folders = self.kh.ensure_folders(library_id)

        report = RoundReport(self.ind.name, mode, 0, 0, 0, 0, 0, False)

        # 0) 补扫:上一轮遗留的非终态文档(P1-05)
        report.rescan_ok = self._rescan_pending()

        # 1) 游标与增量
        cursor_out: dict[str, str] = {}
        uploaded: list[dict[str, Any]] = []
        cursor = self.state.get_cursor(self.ind.name)
        if cursor is None:
            # P0-01/P1-15:首轮引导——只推进游标,历史不灌日报
            count, cursor = self.aihot.bootstrap()
            report.bootstrapped = True
            report.changes = count
            self.state.log("info", f"{self.ind.name} 首轮引导:快照 {count} 条,不回灌历史日报；仍同步当前热点事件", "")

        changes = list(self.aihot.iter_all_changes(cursor, cursor_out))
        report.changes = len(changes)
        removes = [c for c in changes if c.op == "remove"]
        if removes:
            report.removed_new = self.state.record_removed(
                self.ind.name, [(c.article_id, c.changed_at) for c in removes]
            )

        # Current hot stories are independent of selected-item watermarks and editions.
        for entry in self.aihot.hot_details()['entries']:
            story_id = entry['story']['publicId']
            story = self.aihot.story_detail(story_id)
            article_ids = list(dict.fromkeys(row['id'] for row in story.get('timeline', [])))
            story['reports'] = [self.aihot.item_detail(item_id) for item_id in article_ids[:MAX_EVENT_REPORTS]]
            story['reports_truncated'] = len(article_ids) > MAX_EVENT_REPORTS
            title = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', story['title'])[:80]
            self._upload_period_doc(library_id, folders['事件追踪'], kind='event', period_key=story_id,
                file_name=f'AIHOT-事件-{self.ind.name}-{title}-{story_id}.docx',
                content=render_event(self.ind.name, story), uploaded=uploaded, report=report)

        # Native editions are the sole report authority. Check every round, including incremental.
        for kind, folder in [('daily', '日报'), ('weekly', '周报'), ('monthly', '月报')]:
            for edition in self.aihot.native_reports(kind):
                period_key = edition['key']
                self._upload_period_doc(library_id, folders[folder], kind=kind, period_key=period_key,
                    file_name=f"AIHOT-{folder}-{self.ind.name}-{period_key}.docx",
                    content=render_native_report(self.ind.name, edition), uploaded=uploaded, report=report)

        # 3) 任务跟踪至终态/超时(P0-02:在 commit 之前)
        for d in uploaded:
            status = self.kh.wait_for_source(d["source_id"], self.cfg.job_poll_timeout)
            if status == "failed":
                status = self._retry_failure(d["source_id"]) or status
            d["job_status"] = status
            if status in ("failed", "blocked_config", "timeout"):
                self.state.log("error", f"{self.ind.name} {d['file_name']} 任务状态 {status}", "")

        # 4) 游标与登记同事务落盘(不变式见 state.py 头注)
        self.state.commit_batch(self.ind.name, cursor_out.get('cursor') or cursor, uploaded)
        return report

    # ── 组件 ─────────────────────────────────────────────────

    def _upload_period_doc(
        self,
        library_id: str,
        folder_id: str,
        *,
        kind: str,
        period_key: str,
        file_name: str,
        content: bytes,
        uploaded: list[dict[str, Any]],
        report: RoundReport,
    ) -> None:
        doc_key = f"{self.ind.name}:{kind}:{period_key}"
        existing = self.state.get_document(doc_key)
        sha = _sha16(content)
        today = today_in(self.cfg.tz)
        if existing and existing["content_sha256"] == sha:
            report.skipped += 1
            log.info("[%s] %s 内容未变,跳过", self.ind.name, doc_key)
            return
        replaces_id = None
        day_replaces, day_key = 0, today.isoformat()
        if existing:
            # Native corrections and withdrawals must converge even after several revisions.
            replaces_id = existing["source_id"]  # 语义:kh_sources.id(契约 §B3)
            day_replaces = (existing.get("day_replaces") or 0) + 1 if existing.get("day_key") == day_key else 1
        key = f"aihot:{self.ind.name}:{kind}:{period_key}:{sha}"
        result = self.kh.upload_docx(library_id, folder_id, file_name, content, key, replaces_id)
        if result.reused:
            report.skipped += 1
        else:
            report.uploaded += 1
        uploaded.append(
            {
                "doc_key": doc_key, "industry": self.ind.name, "kind": kind, "period_key": period_key,
                "source_id": result.source_id, "version_id": result.version_id,
                "content_sha256": sha, "file_name": file_name,
                "job_id": None, "job_status": "pending",
                "day_key": day_key, "day_replaces": day_replaces,
                "updated_at": today.isoformat(),
            }
        )

    def _rescan_pending(self) -> int:
        """P1-05:补扫非终态文档;blocked_config 恢复、timeout 收敛都在这里。"""
        ok = 0
        for d in self.state.pending_documents(self.ind.name, NONTERMINAL_JOB_STATUSES):
            status = self.kh.wait_for_source(d["source_id"], self.cfg.job_poll_timeout)
            if status == "failed":
                status = self._retry_failure(d["source_id"]) or status
            self.state.update_job(d["doc_key"], None, status)
            if status in ("succeeded", "partial", "success"):
                ok += 1
                # 补扫收敛后,游标不变(早已推进或本就不受影响)
            elif status in ("failed", "blocked_config", "timeout"):
                self.state.log("error", f"{self.ind.name} 补扫:{d['file_name']} 仍为 {status}", "")
        return ok

    def _retry_failure(self, source_id: str) -> str | None:
        """failed 任务重试一次:取该源最新 job(列表 DESC 首条,P1-13)。"""
        try:
            jobs = self.kh.jobs_for_source(source_id)
            if not jobs:
                return None
            self.kh.retry_job(jobs[0]["id"])
            return self.kh.wait_for_source(source_id, self.cfg.job_poll_timeout)
        except KnowhubError as exc:
            log.warning("重试失败 %s: %s", source_id, exc)
            return None


def run_round(cfg: Config, state: State, mode: str = "edition") -> list[RoundReport]:
    """跑一轮:逐行业同步(串行;多行业并行为 P3 项,P1-12)。"""
    reports: list[RoundReport] = []
    kh = KnowhubClient(cfg.knowhub_base, cfg.knowhub_username, cfg.knowhub_password, cfg.user_agent)
    for ind in cfg.industries:
        aihot = AihotClient(ind.aihot_base, cfg.user_agent)
        syncer = IndustrySync(cfg, ind, aihot, kh, state)
        try:
            reports.append(syncer.run(mode=mode))
            state.log("info", f"{ind.name} 轮次完成 mode={mode}", "")
        except Exception as exc:  # noqa: BLE001 - 单行业失败不阻断其他行业;细分见 P1-02
            state.log("error", f"{ind.name} 轮次失败", repr(exc))
            log.exception("[%s] 轮次失败", ind.name)
    return reports


def verify(cfg: Config, state: State) -> list[str]:
    """对账(P1-19 双向):state ↔ knowhub 按文件名与 source_id 双向核对。"""
    issues: list[str] = []
    kh = KnowhubClient(cfg.knowhub_base, cfg.knowhub_username, cfg.knowhub_password, cfg.user_agent)
    kh.login()
    for ind in cfg.industries:
        try:
            library_id = kh.find_library(ind.library_name)
            folders = kh.ensure_folders(library_id)
        except Exception as exc:  # noqa: BLE001
            issues.append(f"{ind.name}: 库不可用 {exc}")
            continue
        remote: dict[str, str] = {}
        for _fname, fid in folders.items():
            for s in kh.list_sources(library_id, fid):
                remote[s["name"]] = s["id"]
        local = {d["file_name"]: d["source_id"] for d in state.all_documents(ind.name)}
        for name, source_id in local.items():
            if name not in remote:
                issues.append(f"{ind.name}: state 有而库中无 {name}")
            elif remote[name] != source_id:
                issues.append(f"{ind.name}: source_id 不一致 {name}: state={source_id} remote={remote[name]}")
        for name in remote:
            if name not in local:
                issues.append(f"{ind.name}: 库中有 AIHOT 文件但 state 无登记 {name}")
    return issues
