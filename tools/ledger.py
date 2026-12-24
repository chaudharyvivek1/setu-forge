#!/usr/bin/env python3
"""The Setu Forge progress ledger.

ops/ledger.json holds one entry per work package (150 of them, from ops/workpackages.json).
The cycle reads it to pick the next package and writes to it when a package changes state.

Usage:
    python3 tools/ledger.py status
    python3 tools/ledger.py next --limit 3
    python3 tools/ledger.py set WP-002 in-progress --branch cycle/012/WP-002-lexer --cycle 12
    python3 tools/ledger.py set WP-002 merged --cycle 12 --note "lexer green on 60 tests"
    python3 tools/ledger.py sync            # add entries for new work packages, keep statuses
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEDGER = ROOT / "ops" / "ledger.json"
INDEX = ROOT / "ops" / "workpackages.json"

# The lane pipeline. Each lane moves a package from one status to the next
# (ops/CYCLE.md has the table).
STATUSES = [
    "pending",      # research lane picks it up
    "briefed",      # implement lane picks it up
    "in-progress",  # a branch exists, work not finished
    "implemented",  # verify lane picks it up
    "verified",     # review lane picks it up
    "reviewed",     # integrate lane picks it up
    "needs-fix",    # bug-fix lane picks it up
    "merged",       # in main
    "blocked",      # three fix rounds failed; branch kept
]


def load() -> dict:
    if LEDGER.exists():
        return json.loads(LEDGER.read_text(encoding="utf-8"))
    return {"workpackages": {}, "updated_at": None}


def save(ledger: dict) -> None:
    ledger["updated_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    LEDGER.write_text(json.dumps(ledger, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")


def seed() -> dict:
    """Create or extend the ledger from ops/workpackages.json without losing statuses."""
    index = json.loads(INDEX.read_text(encoding="utf-8"))
    ledger = load()
    wps = ledger.setdefault("workpackages", {})
    for w in index["workpackages"]:
        if w["id"] not in wps:
            wps[w["id"]] = {
                "phase": int(w["phase"]),
                "area": w["area"],
                "title": w["title"],
                "estimate": w["estimate"],
                "status": "pending",
                "branch": None,
                "cycle": None,
                "note": "",
            }
    ledger["order"] = [w["id"] for w in index["workpackages"]]
    save(ledger)
    return ledger


def cmd_status(ledger: dict) -> int:
    wps = ledger["workpackages"]
    counts = {s: 0 for s in STATUSES}
    phases: dict[int, dict[str, int]] = {}
    for wp in wps.values():
        counts[wp["status"]] = counts.get(wp["status"], 0) + 1
        ph = phases.setdefault(wp["phase"], {s: 0 for s in STATUSES})
        ph[wp["status"]] = ph.get(wp["status"], 0) + 1
    done = counts["merged"]
    print(f"work packages: {done}/{len(wps)} merged  |  " + "  ".join(f"{k}={v}" for k, v in counts.items()))
    for ph in sorted(phases):
        print(f"  phase {ph}: " + " ".join(f"{k}={v}" for k, v in phases[ph].items() if v))
    return 0


def next_wps(ledger: dict, limit: int, statuses: list[str]) -> list[str]:
    """The next packages in the given statuses, in phase order then id."""
    wps = ledger["workpackages"]
    order = ledger.get("order") or sorted(wps)
    picked = [w for w in order if wps[w]["status"] in statuses]
    picked.sort(key=lambda wp_id: (wps[wp_id]["phase"], wp_id))
    return picked[:limit]


def cmd_next(ledger: dict, limit: int, statuses: list[str]) -> int:
    picked = next_wps(ledger, limit, statuses)
    out = []
    for wp_id in picked:
        wp = ledger["workpackages"][wp_id]
        out.append({"id": wp_id, "phase": wp["phase"], "area": wp["area"],
                    "status": wp["status"], "branch": wp["branch"], "title": wp["title"]})
    print(json.dumps(out, indent=1, ensure_ascii=False))
    return 0


def cmd_set(ledger: dict, args) -> int:
    wps = ledger["workpackages"]
    if args.wp not in wps:
        print(f"unknown work package: {args.wp}", file=sys.stderr)
        return 1
    if args.status not in STATUSES:
        print(f"unknown status: {args.status} (one of {', '.join(STATUSES)})", file=sys.stderr)
        return 1
    wp = wps[args.wp]
    wp["status"] = args.status
    if args.branch:
        wp["branch"] = args.branch
    if args.cycle is not None:
        wp["cycle"] = args.cycle
    if args.note:
        wp["note"] = args.note
    save(ledger)
    print(f"{args.wp} -> {args.status}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    p_next = sub.add_parser("next")
    p_next.add_argument("--limit", type=int, default=3)
    p_next.add_argument("--status", default="pending",
                        help="comma separated statuses, e.g. briefed,in-progress")
    p_set = sub.add_parser("set")
    p_set.add_argument("wp")
    p_set.add_argument("status")
    p_set.add_argument("--branch", default="")
    p_set.add_argument("--cycle", type=int, default=None)
    p_set.add_argument("--note", default="")
    sub.add_parser("sync")

    args = ap.parse_args()
    ledger = seed() if (args.cmd == "sync" or not LEDGER.exists()) else load()
    if args.cmd == "status":
        return cmd_status(ledger)
    if args.cmd == "next":
        return cmd_next(ledger, args.limit, [s.strip() for s in args.status.split(",") if s.strip()])
    if args.cmd == "set":
        return cmd_set(ledger, args)
    if args.cmd == "sync":
        print(f"ledger synced: {len(ledger['workpackages'])} work packages")
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
