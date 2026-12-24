#!/usr/bin/env python3
"""Check the plan document set: every internal link resolves, every index count is right,
and every document in the set has an owner.

Usage: python3 tools/check_docs.py
Exit 0 when clean, 1 when a check fails.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs" / "setu-plan"
FENCE = re.compile(r"```.*?```", re.S)
LINK = re.compile(r"\[([^\]]*)\]\(([^)\s]+)\)")
COUNT = re.compile(r"\*\*Documents:\*\*\s*(\d+)")


def strip_code(text: str) -> str:
    return FENCE.sub("", text)


def main() -> int:
    bad_links = 0
    links = 0
    bad_counts = 0
    missing_owner = 0

    files = sorted(DOCS.rglob("*.md"))
    for path in files:
        text = path.read_text(encoding="utf-8")
        body = strip_code(text)
        for m in LINK.finditer(body):
            href = m.group(2).split("#")[0]
            if not href or href.startswith(("http://", "https://", "mailto:")):
                continue
            links += 1
            if not (path.parent / href).resolve().exists():
                bad_links += 1
                if bad_links <= 20:
                    print(f"broken link: {path.relative_to(ROOT)} -> {href}")
        if path.name == "INDEX.md":
            m = COUNT.search(text)
            if m:
                actual = len([p for p in path.parent.glob("*.md") if p.name != "INDEX.md"])
                if int(m.group(1)) != actual:
                    bad_counts += 1
                    print(f"index count: {path.relative_to(ROOT)} says {m.group(1)}, has {actual}")
        elif "**Doc ID:**" in text and "**Owner:**" not in text:
            missing_owner += 1
            print(f"no owner: {path.relative_to(ROOT)}")

    print(f"docs: {len(files)} files, {links} internal links, {bad_links} broken, "
          f"{bad_counts} bad index counts, {missing_owner} unowned")
    return 1 if (bad_links or bad_counts or missing_owner) else 0


if __name__ == "__main__":
    sys.exit(main())
