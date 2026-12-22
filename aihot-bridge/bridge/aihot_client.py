"""AIHOT v1 客户端:账本快照/增量 + 热榜/日报读取。

契约:docs/INTERFACE-CONTRACT.md §A。

v2(MiniMax 审查后):
- P0-01/P1-15:新增 bootstrap()——首轮只翻页快照、只推进游标,不产出渲染流;
  历史条目不会灌进"今日日报"窗口。
- P0-05(防御部分):翻页卡死保护——连续 3 页游标不前进即抛 PaginationStuck。
  (注:审查对"翻页形参用错"的指控经核实为误报——AIHOT v1.ts:32 queryKeys
  就是 ["fields","limit","page"],page 的值即上页响应的 cursor。)
- P1-03:去掉响应体的 data 剥壳猜测,AIHOT v1 顶层即业务体,严格按契约解。
"""

from __future__ import annotations

import time
import re
from dataclasses import dataclass
from typing import Any, Iterator

import requests

SNAPSHOT_PATH = "/api/v1/selected/snapshot"
CHANGES_PATH = "/api/v1/selected/changes"
HOT_PATH = "/api/v1/hot-topics"
WEEKLY_LATEST_PATH = "/api/v1/weeklies/latest"


class SnapshotRequired(Exception):
    """AIHOT 返回 409 snapshot_required:账本已重建,调用方须重开快照。"""


class PaginationStuck(Exception):
    """翻页游标连续多页不前进(服务端异常/契约变化),中止防死循环防漏拉。"""


@dataclass(frozen=True)
class Change:
    op: str                      # "upsert" | "remove"
    changed_at: str              # ISO8601(带时区)
    item: dict[str, Any] | None  # upsert 时为 V1Item;remove 时为 None
    article_id: str              # 两种 op 都有(upsert 取 item["id"])


class AihotClient:
    def __init__(self, base_url: str, user_agent: str, timeout: int = 30) -> None:
        self._http = requests.Session()
        self._http.headers["User-Agent"] = user_agent
        self._base = base_url.rstrip("/")
        self._timeout = timeout

    # ── 读取辅助 ─────────────────────────────────────────────

    def hot_topics(self) -> dict[str, Any]:
        return self._get_json(HOT_PATH)

    def hot_details(self) -> dict[str, Any]:
        data = self._get_json('/api/site/hot')
        if not isinstance(data.get('entries'), list):
            raise ValueError('hot entries contract changed')
        return data

    def story_detail(self, story_id: str) -> dict[str, Any]:
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', story_id):
            raise ValueError('invalid story id')
        return self._get_json('/api/site/stories/' + story_id)

    def item_detail(self, item_id: str) -> dict[str, Any]:
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}', item_id):
            raise ValueError('invalid article id')
        return self._get_json('/api/site/items/' + item_id)

    def weekly_latest(self) -> dict[str, Any] | None:
        r = self._http.get(self._base + WEEKLY_LATEST_PATH, timeout=self._timeout)
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.json()

    # ── 账本 ─────────────────────────────────────────────────

    def bootstrap(self) -> tuple[int, str]:
        """首轮引导:翻完快照,返回 (条目数, 末游标)。只用于推进游标,
        调用方不得把快照条目当"新增"渲染(P0-01/P1-15)。"""
        items, cursor = self._paginate(SNAPSHOT_PATH, {"fields": "minimal"}, 500, key="items")
        return len(items), cursor

    def changes(self, cursor: str, limit: int = 100) -> tuple[list[Change], str, bool]:
        """一页增量。返回 (changes, next_cursor, has_more)。游标失效抛 SnapshotRequired。"""
        r = self._http.get(
            self._base + CHANGES_PATH, params={"cursor": cursor, "limit": limit}, timeout=self._timeout
        )
        if r.status_code == 409 and "snapshot_required" in r.text:
            raise SnapshotRequired(r.text)
        r.raise_for_status()
        body = r.json()
        out: list[Change] = []
        for c in body.get("changes", []):
            if c["op"] == "upsert":
                out.append(Change("upsert", c["changedAt"], c["item"], c["item"]["id"]))
            else:
                out.append(Change("remove", c["changedAt"], None, c["id"]))
        return out, body["cursor"], bool(body["hasMore"])

    def iter_all_changes(self, cursor: str, cursor_out: dict[str, str] | None = None) -> Iterator[Change]:
        """增量拉到头的生成器(cursor 必须非空;首轮引导先走 bootstrap)。

        cursor_out:可选字典,每成功一页写入最新游标供调用方批末提交(方案 §7)。
        409 时内部重开快照重对账,最多 3 次防服务端异常循环。
        """
        if not cursor:
            raise ValueError("iter_all_changes 需要非空游标;首轮请先 bootstrap()")
        epoch_retries = 0
        while True:
            try:
                changes, cursor, has_more = self.changes(cursor)
            except SnapshotRequired:
                epoch_retries += 1
                if epoch_retries > 3:
                    raise
                # 账本重建:重开快照对账一次(全量 upsert 流),游标换新
                items, cursor = self._paginate(SNAPSHOT_PATH, {"fields": "default"}, 500, key="items")
                if cursor_out is not None:
                    cursor_out["cursor"] = cursor
                for item in items:
                    yield Change("upsert", item.get("publishedAt", ""), item, item["id"])
                continue
            if cursor_out is not None:
                cursor_out["cursor"] = cursor
            yield from changes
            if not has_more:
                return
            time.sleep(0.2)  # 轻限速;如响应带 Retry-After 应优先遵循(P2-03,待实测)

    def native_reports(self, kind: str) -> list[dict[str, Any]]:
        if kind not in ('daily', 'weekly', 'monthly'):
            raise ValueError('unsupported report kind')
        index = self._get_json(f'/api/site/reports/{kind}')
        import os
        token = os.environ.get('KNOWHUB_INTEGRATION_TOKEN', '')
        reports = []
        # Public index is bounded by the native engine. Re-read to reflect withdrawals/revisions.
        for item in index['items']:
            report = self._get_json(f'/api/site/reports/{kind}/{item["key"]}')
            if token:
                response = self._http.get(self._base + f'/api/integrations/knowhub/briefing/{kind}/{item["key"]}',
                                          headers={'Authorization': 'Bearer ' + token}, timeout=self._timeout)
                response.raise_for_status()
                report['briefing'] = response.json().get('briefing')
            reports.append(report)
        return reports

    # ── 内部 ─────────────────────────────────────────────────

    def _get_json(self, path: str) -> dict[str, Any]:
        r = self._http.get(self._base + path, timeout=self._timeout)
        r.raise_for_status()
        return r.json()  # AIHOT v1 顶层即业务体,不剥壳(P1-03)

    def _paginate(self, path: str, params: dict[str, Any], limit: int, *, key: str) -> tuple[list, str]:
        """翻页:query 形参 page = 上一页响应的 cursor(v1.ts queryKeys 核实)。
        卡死保护:连续 3 页 cursor 不变即抛错(P0-05 防御)。"""
        page: str | None = None
        acc: list = []
        last_cursor: str | None = None
        stuck = 0
        while True:
            p = dict(params, limit=limit)
            if page:
                p["page"] = page
            r = self._http.get(self._base + path, params=p, timeout=self._timeout)
            r.raise_for_status()
            body = r.json()
            acc.extend(body[key])
            cursor = body["cursor"]
            stuck = stuck + 1 if cursor == last_cursor else 0
            if stuck >= 3:
                raise PaginationStuck(f"{path}: 游标 {cursor!r} 连续 3 页未前进")
            last_cursor = cursor
            if not body["hasMore"]:
                return acc, cursor
            page = cursor
