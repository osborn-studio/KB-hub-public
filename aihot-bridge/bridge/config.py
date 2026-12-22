"""环境变量配置。字段含义见 config.example.env 与 docs/INTERFACE-CONTRACT.md §C。

v2(MiniMax 审查后):行业名合法性校验、出刊时区/时刻配置化、密码 redact、
原生期刊内容变更使用哈希去重与版本更新。审查意见见 docs/REVIEW-minimax-v1.md。
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path
from zoneinfo import ZoneInfo

INDUSTRY_NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,16}$")  # P2-01:文件名/表单安全
TERMINAL_JOB_STATUSES = ("succeeded", "partial")
NONTERMINAL_JOB_STATUSES = ("pending", "queued", "running", "retry_wait", "blocked_config", "timeout", "unknown")


@dataclass(frozen=True)
class Industry:
    """一个行业 = 一个 AIHOT 实例 + knowhub 一个目标库。"""

    name: str          # 文件名前缀与 state 隔离;限 [A-Za-z0-9_-]{1,16}
    aihot_base: str    # AIHOT api 基址
    library_name: str  # knowhub 预建库名


@dataclass(frozen=True)
class Config:
    industries: tuple[Industry, ...]
    knowhub_base: str
    knowhub_username: str
    knowhub_password: str
    state_dir: Path
    job_poll_timeout: int
    user_agent: str
    tz: ZoneInfo                       # P0-04:窗口与"今日"都用此时区
    edition_hour: int                  # 出刊时刻(本地=配置时区),默认 8

    @property
    def state_db(self) -> Path:
        return self.state_dir / "state.sqlite"

    def __repr__(self) -> str:  # P1-08:日志/异常信息不泄漏密码
        pwd = "*" * 8 if self.knowhub_password else ""
        return (
            f"Config(industries={[i.name for i in self.industries]}, knowhub_base={self.knowhub_base!r}, "
            f"username={self.knowhub_username!r}, password={pwd!r}, "
            f"tz={self.tz.key!r}, edition_hour={self.edition_hour})"
        )


def _industries(raw: str) -> tuple[Industry, ...]:
    out: list[Industry] = []
    for part in raw.split(";"):
        part = part.strip()
        if not part:
            continue
        fields = [f.strip() for f in part.split("|")]
        if len(fields) != 3:
            raise ValueError(f"AIHOT_INDUSTRIES 条目格式应为 行业|URL|库名: {part!r}")
        if not INDUSTRY_NAME_RE.match(fields[0]):
            raise ValueError(f"行业名 {fields[0]!r} 须匹配 {INDUSTRY_NAME_RE.pattern}(文件名/表单安全)")
        out.append(Industry(name=fields[0], aihot_base=fields[1].rstrip("/"), library_name=fields[2]))
    if not out:
        raise ValueError("AIHOT_INDUSTRIES 至少配置一个行业")
    return tuple(out)


def load(env: dict[str, str] | None = None) -> Config:
    e = env if env is not None else dict(os.environ)
    return Config(
        industries=_industries(e.get("AIHOT_INDUSTRIES", "")),
        knowhub_base=e["KNOWHUB_BASE"].rstrip("/"),
        knowhub_username=e["KNOWHUB_USERNAME"],
        knowhub_password=e["KNOWHUB_PASSWORD"],
        state_dir=Path(e.get("BRIDGE_STATE_DIR", "./state")),
        job_poll_timeout=int(e.get("JOB_POLL_TIMEOUT_SECONDS", "600")),
        user_agent=e.get("USER_AGENT", "aihot-bridge/0.1"),
        tz=ZoneInfo(e.get("BRIDGE_TZ", "Asia/Shanghai")),
        edition_hour=int(e.get("EDITION_HOUR_LOCAL", "8")),
    )
