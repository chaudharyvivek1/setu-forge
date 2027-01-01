#!/usr/bin/env python3
"""Generate the Setu Forge agent registry and the work-package index from the plan docs.

The plan says the fleet is generated from the same data as the documents: a document
without an owner is a build failure and an agent that owns two documents is a registry
error.  This script is that generator.

Usage:
    python3 tools/gen_registry.py            # write agents/registry.json + ops/workpackages.json
    python3 tools/gen_registry.py --check    # exit 1 if the committed files are out of date
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs" / "setu-plan"
AGENTS_DIR = DOCS / "05-agents"
WP_DIR = DOCS / "07-engineering" / "workpackages"
DIAG_DIR = DOCS / "02-compiler" / "diagnostics"

REGISTRY = ROOT / "agents" / "registry.json"
WPS = ROOT / "ops" / "workpackages.json"


def field(text: str, name: str) -> str:
    m = re.search(r"^\|\s*" + re.escape(name) + r"\s*\|\s*(.+?)\s*\|\s*$", text, re.M)
    return m.group(1).strip() if m else ""


def parse_agent(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    title = next((l[2:].strip() for l in text.splitlines() if l.startswith("# ")), path.stem)
    m = re.search(r"\*\*Doc ID:\*\*\s*([A-Z]+-\d+).*?\*\*Type:\*\*\s*([a-z-]+)", text)
    doc_id, doc_type = (m.group(1), m.group(2)) if m else ("", "")
    summary = next((l[1:].strip() for l in text.splitlines() if l.startswith("> ")), "")
    tools = field(text, "Tools")
    budget = field(text, "Budget")
    return {
        "id": doc_id,
        "name": title,
        "doc": f"docs/setu-plan/05-agents/{path.name}",
        "type": doc_type,
        "group": field(text, "Group"),
        "level": field(text, "Level"),
        "tools": [t.strip() for t in tools.split(",") if t.strip()],
        "budget": budget,
        "inputs": field(text, "Inputs"),
        "outputs": field(text, "Outputs"),
        "mission": summary,
    }


def parse_wp(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    title = next((l[2:].strip() for l in text.splitlines() if l.startswith("# ")), path.stem)
    m = re.search(r"\*\*Doc ID:\*\*\s*([A-Z]+-\d+(?:\.\d+)*)", text)
    return {
        "id": m.group(1) if m else path.stem,
        "title": title,
        "doc": f"docs/setu-plan/07-engineering/workpackages/{path.name}",
        "area": field(text, "Area"),
        "phase": field(text, "Phase"),
        "estimate": field(text, "Estimate"),
    }


def parse_diag(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    title = next((l[2:].strip() for l in text.splitlines() if l.startswith("# ")), path.stem)
    m = re.search(r"\*\*Doc ID:\*\*\s*([A-Z]\d+)", text)
    return {
        "code": m.group(1) if m else path.stem,
        "title": title,
        "severity": field(text, "Severity"),
        "category": field(text, "Category"),
        "phase": field(text, "Phase"),
        "golden_test": field(text, "Golden test"),
    }


def build() -> tuple[dict, dict]:
    agents = [parse_agent(p) for p in sorted(AGENTS_DIR.glob("*.md")) if p.name != "INDEX.md"]
    owners: dict[str, str] = {}
    for a in agents:
        if a["doc"] in owners:
            raise SystemExit(f"registry error: {a['doc']} has two owners")
        owners[a["doc"]] = a["id"]
    if not agents or any(not a["id"] for a in agents):
        raise SystemExit("registry error: an agent document has no doc id")

    wps = [parse_wp(p) for p in sorted(WP_DIR.glob("WP-*.md"))]
    diags = [parse_diag(p) for p in sorted(DIAG_DIR.glob("E*.md"))] + [
        parse_diag(p) for p in sorted(DIAG_DIR.glob("W*.md"))
    ]

    registry = {
        "generated_by": "tools/gen_registry.py",
        "source": "docs/setu-plan/05-agents",
        "count": len(agents),
        "by_level": _count(a["level"] for a in agents),
        "by_group": _count(a["group"] for a in agents),
        "agents": agents,
    }
    wp_index = {
        "generated_by": "tools/gen_registry.py",
        "source": "docs/setu-plan/07-engineering/workpackages",
        "count": len(wps),
        "by_phase": _count(w["phase"] for w in wps),
        "workpackages": wps,
        "diagnostics": {"count": len(diags), "codes": [d["code"] for d in diags]},
    }
    return registry, wp_index


def _count(values) -> dict:
    out: dict[str, int] = {}
    for v in values:
        out[v] = out.get(v, 0) + 1
    return dict(sorted(out.items()))


def main() -> int:
    registry, wp_index = build()
    payload = {
        REGISTRY: json.dumps(registry, indent=1, ensure_ascii=False) + "\n",
        WPS: json.dumps(wp_index, indent=1, ensure_ascii=False) + "\n",
    }
    if "--check" in sys.argv:
        stale = [str(p.relative_to(ROOT)) for p, s in payload.items()
                 if not p.exists() or p.read_text(encoding="utf-8") != s]
        if stale:
            print("out of date: " + ", ".join(stale) + " (run python3 tools/gen_registry.py)")
            return 1
        print("registry ok: %d agents, %d work packages, %d diagnostics"
              % (registry["count"], wp_index["count"], wp_index["diagnostics"]["count"]))
        return 0
    for p, s in payload.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(s, encoding="utf-8")
    print("wrote %s (%d agents)" % (REGISTRY.relative_to(ROOT), registry["count"]))
    print("wrote %s (%d work packages, %d diagnostics)"
          % (WPS.relative_to(ROOT), wp_index["count"], wp_index["diagnostics"]["count"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
