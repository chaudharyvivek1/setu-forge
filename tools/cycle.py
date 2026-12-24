#!/usr/bin/env python3
"""Cycle bookkeeping for ops/state.json.

Usage:
    python3 tools/cycle.py begin                 # increment the cycle number, print it
    python3 tools/cycle.py end --merged 2 --blocked 0
    python3 tools/cycle.py deadline              # seconds left in the run window (negative = over)
    python3 tools/cycle.py set-cron <cron-id>    # record the scheduled task id
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "ops" / "state.json"


def now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def z(d: datetime) -> str:
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def load() -> dict:
    return json.loads(STATE.read_text(encoding="utf-8"))


def save(state: dict) -> None:
    STATE.write_text(json.dumps(state, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("begin")
    p_end = sub.add_parser("end")
    p_end.add_argument("--merged", type=int, default=0)
    p_end.add_argument("--blocked", type=int, default=0)
    sub.add_parser("deadline")
    sub.add_parser("round")
    sub.add_parser("round-next")
    p_cron = sub.add_parser("set-cron")
    p_cron.add_argument("cron_id")
    args = ap.parse_args()

    state = load()

    if args.cmd == "round":
        print(int(state.get("round", 0)))
        return 0

    if args.cmd == "round-next":
        state["round"] = int(state.get("round", 0)) + 1
        state["last_round"] = {"round": state["round"] - 1, "ended_at": z(now())}
        save(state)
        print(state["round"])
        return 0

    if args.cmd == "deadline":
        left = (datetime.strptime(state["deadline"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc) - now()).total_seconds()
        print(int(left))
        return 0 if left > 0 else 3

    if args.cmd == "set-cron":
        state["cron_id"] = args.cron_id
        save(state)
        print(f"cron_id = {args.cron_id}")
        return 0

    if args.cmd == "begin":
        if state.get("status") == "complete":
            print("state is complete — the run window is over", file=sys.stderr)
            return 1
        state["cycle"] = int(state.get("cycle", 0)) + 1
        state["status"] = "running"
        state.setdefault("counters", {})["cycles"] = state.get("counters", {}).get("cycles", 0) + 1
        save(state)
        print(state["cycle"])
        return 0

    if args.cmd == "end":
        state["last_cycle"] = {"cycle": state["cycle"], "ended_at": z(now()),
                               "merged": args.merged, "blocked": args.blocked}
        c = state.setdefault("counters", {})
        c["merged"] = c.get("merged", 0) + args.merged
        c["blocked"] = c.get("blocked", 0) + args.blocked
        state["last_verified_at"] = z(now())
        save(state)
        print(f"cycle {state['cycle']} recorded: merged={args.merged} blocked={args.blocked}")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
