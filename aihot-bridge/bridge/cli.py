"""命令行入口:once / verify / daemon。

用法:
    python -m bridge.cli once --mode edition        # 出刊档(工作日 08:10;周一自动含周报)
    python -m bridge.cli once --mode incremental    # 增量档(每 2h:补扫非终态任务 + 推进游标)
    python -m bridge.cli verify                     # 对账(state ↔ knowhub 双向)
    python -m bridge.cli once --prune-logs 30       # 顺带清理 30 天前日志(P2-06)

daemon 常驻调度:工作日到达 EDITION_HOUR_LOCAL 后跑一次 edition,其余轮次按间隔跑 incremental。
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from datetime import datetime
from pathlib import Path


def _load_all() -> tuple:
    from . import config as config_mod
    from .state import State
    from .sync import run_round, verify

    env_path = Path(".env")
    if env_path.exists():
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, _, v = line.partition("=")
                os.environ.setdefault(k.strip(), v.strip())
    cfg = config_mod.load()
    state = State(cfg.state_db)
    return cfg, state, run_round, verify


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    parser = argparse.ArgumentParser(prog="bridge")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_once = sub.add_parser("once", help="跑一轮同步")
    p_once.add_argument("--mode", choices=("edition", "incremental"), default="edition",
                        help="兼容已有调度参数；两种模式均同步原生期刊与热点，不另行拼接日报")
    p_once.add_argument("--prune-logs", type=int, metavar="DAYS", default=None, help="顺带清理 DAYS 天前日志")
    sub.add_parser("verify", help="对账 state vs knowhub")
    p_daemon = sub.add_parser("daemon", help="常驻调度 edition/incremental")
    p_daemon.add_argument("--interval", type=int, default=int(os.getenv("BRIDGE_DAEMON_INTERVAL_SECONDS", "7200")),
                          help="增量轮次间隔秒数,默认 7200")
    args = parser.parse_args()

    cfg, state, run_round, verify = _load_all()

    if args.cmd == "once":
        if args.prune_logs:
            removed = state.prune(args.prune_logs)
            print(f"已清理 {removed} 条过期日志")
        reports = run_round(cfg, state, mode=args.mode)
        for r in reports:
            print(
                f"[{r.industry}] mode={r.mode} bootstrapped={r.bootstrapped} changes={r.changes} "
                f"uploaded={r.uploaded} skipped={r.skipped} removed_new={r.removed_new} rescan_ok={r.rescan_ok}"
            )
        return 0
    if args.cmd == "verify":
        issues = verify(cfg, state)
        for i in issues:
            print("DIFF", i)
        print(f"对账完成:{len(issues)} 项差异")
        return 1 if issues else 0
    if args.cmd == "daemon":
        interval = max(30, args.interval)
        edition_day = None
        logging.getLogger(__name__).info("daemon started interval=%ss tz=%s", interval, cfg.tz.key)
        try:
            while True:
                local = datetime.now(cfg.tz)
                is_edition = local.weekday() < 5 and local.hour >= cfg.edition_hour and edition_day != local.date()
                mode = "edition" if is_edition else "incremental"
                try:
                    reports = run_round(cfg, state, mode=mode)
                    for report in reports:
                        logging.getLogger(__name__).info(
                            "[%s] mode=%s changes=%s uploaded=%s skipped=%s",
                            report.industry, report.mode, report.changes, report.uploaded, report.skipped,
                        )
                    if is_edition:
                        edition_day = local.date()
                except Exception:
                    logging.getLogger(__name__).exception("daemon round failed mode=%s", mode)
                time.sleep(interval)
        except KeyboardInterrupt:
            logging.getLogger(__name__).info("daemon stopped")
            return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
