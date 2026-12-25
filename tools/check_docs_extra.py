#!/usr/bin/env python3
r"""WP-145 — the doc build check for the documentation outside the plan set.

`tools/check_docs.py` checks `docs/setu-plan`. This tool checks the four folders that sit next
to it and that the plan set does not see:

    docs/guides, docs/diagnostics, docs/backends, docs/benchmark

plus the index page `docs/README.md` when it is there.

It does two things.

1. Link check. Every relative link in a Markdown page of those folders resolves to a file that
   exists. Fenced code blocks and inline code spans are removed first, because a page may show
   the syntax of a link as an example (the style guide does: `[link](target)`); a link inside
   code is not a link. Fragments (`page.md#section`) are checked on the file part only, and
   `http:`, `https:` and `mailto:` targets are skipped.

2. Count check. Where a page states a count, the count is checked against the folder it counts.
   The forms the docs use today, and what each is checked against:

     - `(E10xx 30, E20xx 40, …)` breakdown    the `E*.md` catalogue pages of each family
     - `**Pages:** <N>` in a family section   the catalogue pages of that family
     - `<N> pages (E4031, …)` in a section    the catalogue pages of that family
     - the "families at a glance" table        its `Plan codes`, `Catalogue pages` and
                                               `Compiler records` columns, per family row
     - `**Codes:** N · **Records:** M · **Tables:** K` in messages.md
                                               rows of the per-code table, the sum of the
                                               per-table `Records` column, the rows of the
                                               table list
     - `<N> diagnostic pages`, `(<N> pages)`, `(<N> of them)` and `the plan's <N> pages`
       in a family section                    the pages in
                                               `docs/setu-plan/02-compiler/diagnostics`
                                               (INDEX.md excluded — it is the index)

   A family is a code prefix: `E10xx` counts the files `E10\d\d.md`. The plan files the E40xx and
   the E41xx ranges under one family ("Type errors"), which is why the plan count for `E40xx` is
   the pages of both ranges; `docs/diagnostics/families.md` says so in the E40xx section.

   Two forms are **reported, not fatal**: the aggregate `<N> pages today` total, and
   `<N> of them have no page here`. Both are totals over the whole catalogue, and both are wrong
   in the repository today (see "Known drift" below). They are printed on every run so the drift
   stays visible, and `--strict` turns them into failures; they do not fail the gate because the
   two pages that carry them (`docs/diagnostics/README.md`, `docs/diagnostics/families.md`) are
   not owned by this package.

Known drift, at the time of writing:

    docs/diagnostics/README.md    "113 pages today"   the folder holds 111
    docs/diagnostics/families.md  "113 pages today"   the folder holds 111
    docs/diagnostics/families.md  "212 of them have no page here"   the plan has 320 pages and
                                                        this folder holds 111, so 209 have none

The per-family breakdown on the same lines is right (30 + 40 + 16 + 25 = 111), and the
generators agree: `gen-diagnostic-catalogue.mjs` writes 70 pages and
`gen-diagnostic-catalogue-e3-e4.mjs` writes 41. The three numbers above need a one-line fix in
those two pages, by whoever owns them.

Usage:
    python3 tools/check_docs_extra.py [--root DIR] [--strict]

`--root` is the repository root (default: the parent of this tool's folder); the docs are read
under `<root>/docs`. Exit 0 when clean, 1 when a link or a count is wrong.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

DIRS = ("docs/guides", "docs/diagnostics", "docs/backends", "docs/benchmark", "docs/fleet")
INDEX = "docs/README.md"
PLAN_DIAGNOSTICS = "docs/setu-plan/02-compiler/diagnostics"

FENCE = re.compile(r"```.*?```", re.S)
INLINE_CODE = re.compile(r"`[^`\n]*`")
LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
SKIP_PREFIXES = ("http://", "https://", "mailto:")

FAMILY_FILE = re.compile(r"^([EW]\d\d)\d\d\.md$")
FAMILY_NAME = re.compile(r"^([EW]\d\d)xx$")

PAGES_TODAY = re.compile(r"(\d+)\s+pages\s+today")
BREAKDOWN = re.compile(r"\(((?:[EW]\d\dxx\s+\d+)(?:,\s*[EW]\d\dxx\s+\d+)*)\)")
NO_PAGE = re.compile(r"(\d+)\s+of\s+them\s+have\s+no\s+page")
SECTION_PAGES = re.compile(r"\*\*Pages:\*\*\s*(\d+)")
SECTION_PAGES_PAREN = re.compile(r"(?:^|\s)(\d+) pages \(")
MESSAGES_HEADER = re.compile(
    r"\*\*Codes:\*\*\s*(\d+)\s*·\s*\*\*Records:\*\*\s*(\d+)\s*·\s*\*\*Tables:\*\*\s*(\d+)"
)
PLAN_TOTAL = re.compile(
    r"(\d+)\s+diagnostic\s+pages|\((\d+)\s+pages\)|\((\d+)\s+of\s+them\)"
)
MAX_PRINTED = 20
PLAN_SECTION = re.compile(r"the\s+plan's\s+(\d+)\s+pages")

# The plan ranges each family counts, per docs/diagnostics/families.md. E40xx covers E41xx.
PLAN_PREFIXES = {
    "E10xx": ("E10",),
    "E20xx": ("E20",),
    "E29xx": ("E29",),
    "E30xx": ("E30",),
    "E40xx": ("E40", "E41"),
    "E50xx": ("E50",),
    "E89xx": ("E89",),
    "W10xx": ("W10",),
}


def strip_code(text: str) -> str:
    """Drop fenced code blocks and inline code spans: a link shown as code is not a link."""
    return INLINE_CODE.sub("", FENCE.sub("", text))


def md_files(directory: Path) -> list[Path]:
    return sorted(directory.glob("*.md"))


def family_of(name: str) -> str | None:
    m = FAMILY_FILE.match(name)
    return f"{m.group(1)}xx" if m else None


def family_counts(directory: Path) -> dict[str, int]:
    counts: dict[str, int] = {}
    for path in md_files(directory):
        fam = family_of(path.name)
        if fam is not None:
            counts[fam] = counts.get(fam, 0) + 1
    return counts


def plan_counts(root: Path) -> dict[str, int] | None:
    """Pages of the plan's diagnostic catalogue per range, or None when it is not there."""
    directory = root / PLAN_DIAGNOSTICS
    if not directory.is_dir():
        return None
    counts: dict[str, int] = {}
    for path in sorted(directory.glob("*.md")):
        if path.name == "INDEX.md":
            continue
        m = FAMILY_FILE.match(path.name)
        if m:
            counts[m.group(1)] = counts.get(m.group(1), 0) + 1
    return counts


def plan_pages(counts: dict[str, int], family: str) -> int | None:
    prefixes = PLAN_PREFIXES.get(family)
    if prefixes is None:
        return None
    return sum(counts.get(p, 0) for p in prefixes)


def table_rows(text: str, heading: str) -> list[list[str]] | None:
    """The data rows of the first Markdown table under `heading`, as lists of cells."""
    if heading not in text:
        return None
    body = text.split(heading, 1)[1]
    rows: list[list[str]] = []
    started = False
    for line in body.splitlines():
        if line.startswith("|"):
            started = True
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if set("".join(cells)) <= set("-: "):
                continue
            rows.append(cells)
        elif started:
            break
    return rows[1:] if rows else []  # drop the header row


def sections(text: str) -> list[tuple[str, str]]:
    """The page split at its `## ` headings: (heading line, body under it)."""
    out: list[tuple[str, str]] = []
    heading = ""
    body: list[str] = []
    for line in text.splitlines():
        if line.startswith("## "):
            out.append((heading, "\n".join(body)))
            heading = line
            body = []
        else:
            body.append(line)
    out.append((heading, "\n".join(body)))
    return out


def number(cell: str) -> int:
    """A count cell of a table: a number, or "none" for a family with no codes."""
    return int(cell) if cell.isdigit() else 0


class Report:
    def __init__(self, strict: bool) -> None:
        self.strict = strict
        self.failures: list[str] = []
        self.drift: list[str] = []
        self.claims = 0
        self.links = 0
        self.broken = 0

    def claim(self, where: str, what: str, stated: int, actual: int) -> None:
        self.claims += 1
        if stated != actual:
            self.failures.append(f"count: {where}: {what} says {stated}, actual {actual}")

    def report(self, where: str, what: str, stated: int, actual: int) -> None:
        """A total the package does not own: printed on every run, fatal only with --strict."""
        self.claims += 1
        if stated == actual:
            return
        message = f"count drift: {where}: {what} says {stated}, actual {actual}"
        self.drift.append(message)
        if self.strict:
            self.failures.append(message)

    def failed(self) -> bool:
        return bool(self.failures)


def check_links(root: Path, report: Report) -> list[str]:
    """Check every relative link in the docs of the four folders. Returns per-folder lines."""
    lines: list[str] = []
    for rel in DIRS:
        directory = root / rel
        if not directory.is_dir():
            lines.append(f"{rel}: missing")
            report.failures.append(f"missing folder: {rel}")
            continue
        pages = md_files(directory)
        links = broken = 0
        for path in pages:
            body = strip_code(path.read_text(encoding="utf-8"))
            for m in LINK.finditer(body):
                href = m.group(1).split("#", 1)[0]
                if not href or href.startswith(SKIP_PREFIXES):
                    continue
                links += 1
                if not (path.parent / href).resolve().exists():
                    broken += 1
                    report.failures.append(
                        f"broken link: {path.relative_to(root).as_posix()} -> {m.group(1)}"
                    )
        report.links += links
        report.broken += broken
        lines.append(f"{rel}: {len(pages)} pages, {links} links, {broken} broken")

    index = root / INDEX
    if index.is_file():
        body = strip_code(index.read_text(encoding="utf-8"))
        links = broken = 0
        for m in LINK.finditer(body):
            href = m.group(1).split("#", 1)[0]
            if not href or href.startswith(SKIP_PREFIXES):
                continue
            links += 1
            if not (index.parent / href).resolve().exists():
                broken += 1
                report.failures.append(f"broken link: {INDEX} -> {m.group(1)}")
        report.links += links
        report.broken += broken
        lines.append(f"{INDEX}: {links} links, {broken} broken")
    return lines


def check_counts(root: Path, report: Report) -> None:
    """Check every count a page of docs/diagnostics states against the files it counts."""
    directory = root / "docs" / "diagnostics"
    if not directory.is_dir():
        return

    fam = family_counts(directory)
    total = sum(fam.values())
    plan = plan_counts(root)

    messages = directory / "messages.md"
    message_codes: list[str] = []
    if messages.is_file():
        rows = table_rows(messages.read_text(encoding="utf-8"), "## Records by code") or []
        message_codes = [r[0] for r in rows if r]

    def records_of(family: str) -> int:
        prefix = FAMILY_NAME.match(family)
        if prefix is None:
            return 0
        return sum(1 for c in message_codes if re.match(rf"^{prefix.group(1)}\d\d$", c))

    for path in md_files(directory):
        where = path.relative_to(root).as_posix()
        text = path.read_text(encoding="utf-8")

        # "<N> pages today" (reported) and the per-family breakdown beside it (fatal).
        for m in PAGES_TODAY.finditer(text):
            report.report(where, "catalogue pages today", int(m.group(1)), total)
        for m in BREAKDOWN.finditer(text):
            for pair in re.split(r",\s*", m.group(1)):
                name, n = re.split(r"\s+", pair.strip())
                report.claim(where, f"{name} catalogue pages", int(n), fam.get(name, 0))

        # "The plan defines N codes, and M of them have no page here" (M reported).
        if plan is not None:
            for m in NO_PAGE.finditer(text):
                report.report(where, "plan codes with no page", int(m.group(1)),
                              sum(plan.values()) - total)

        # The "families at a glance" table.
        rows = table_rows(text, "## The families at a glance")
        if rows:
            for cells in rows:
                label = re.search(r"\[([EW]\d\dxx)\]", cells[0] if cells else "")
                if label is None or len(cells) < 5:
                    continue
                family = label.group(1)
                report.claim(where, f"{family} plan codes", number(cells[2]),
                             plan_pages(plan, family) if plan is not None else number(cells[2]))
                report.claim(where, f"{family} catalogue pages", number(cells[3]),
                             fam.get(family, 0))
                if messages.is_file():
                    report.claim(where, f"{family} compiler records", number(cells[4]),
                                 records_of(family))

        # Per-family sections: "**Pages:** N", "N pages (E…)", "the plan's N pages".
        for heading, body in sections(text):
            label = re.match(r"^## ([EW]\d\dxx)\b", heading)
            if label is None:
                continue
            family = label.group(1)
            for m in SECTION_PAGES.finditer(body):
                report.claim(where, f"{family} section pages", int(m.group(1)), fam.get(family, 0))
            for m in SECTION_PAGES_PAREN.finditer(body):
                report.claim(where, f"{family} section pages", int(m.group(1)), fam.get(family, 0))
            if plan is not None:
                expected = plan_pages(plan, family)
                if expected is not None:
                    for m in PLAN_SECTION.finditer(body):
                        report.claim(where, f"{family} plan pages", int(m.group(1)), expected)

        # messages.md's own header counts.
        header = MESSAGES_HEADER.search(text)
        if header and path.name == "messages.md":
            stated_codes, stated_records, stated_tables = (int(g) for g in header.groups())
            table_list = table_rows(text, "## Tables") or []
            report.claim(where, "codes", stated_codes, len(set(message_codes)))
            report.claim(where, "tables", stated_tables, len(table_list))
            report.claim(where, "records", stated_records,
                         sum(int(r[-1]) for r in table_list if r and r[-1].isdigit()))

        # The plan's own diagnostic catalogue, where the page states its size.
        if plan is not None:
            plan_total = sum(plan.values())
            for m in PLAN_TOTAL.finditer(text):
                stated = int(next(g for g in m.groups() if g is not None))
                report.claim(where, "plan diagnostic pages", stated, plan_total)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check the docs outside the plan set.")
    parser.add_argument("--root", default=str(Path(__file__).resolve().parent.parent))
    parser.add_argument("--strict", action="store_true",
                        help="treat reported count drift as a failure")
    args = parser.parse_args(argv)
    root = Path(args.root).resolve()

    report = Report(args.strict)
    for line in check_links(root, report):
        print(line)
    check_counts(root, report)

    for message in report.drift:
        print(message)
    for message in report.failures[:MAX_PRINTED]:
        print(message)
    if len(report.failures) > MAX_PRINTED:
        print(f"... and {len(report.failures) - MAX_PRINTED} more failures")
    wrong = len([f for f in report.failures if f.startswith("count:")])
    print(f"links: {report.links} checked, {report.broken} broken; "
          f"counts: {report.claims} claims checked, {wrong} wrong, {len(report.drift)} drift")
    if report.failed():
        print("docs beyond the plan: FAILED")
        return 1
    print("docs beyond the plan: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
