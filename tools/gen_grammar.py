#!/usr/bin/env python3
"""Generate the Setu grammar tables from `grammar/setu.ebnf`.

The plan makes the grammar file the single source: parser tables, the formatter and
syntax highlighting are generated from it and cannot drift
(docs/setu-plan/01-language/grammar/grammar-change.md, ADR-057).  This script is the
generator for the tables that are committed to the repository:

    src/frontend/grammar.ts
        - the GRAM-012 operator precedence table (15 levels, associativity where the
          plan states it).  Since 2026-12-26 the plan page operators.md carries the table
          the parser implements (src/frontend/parser.ts, BINARY_LEVELS), including the
          shift operators and the bitwise operators, so PRECEDENCE is the parser's table.
        - the support precedence table: a second `(* @prec *)` block, for a grammar file
          whose @support section still carries an operator table of its own.  The
          AUDIT-P3 addendum has been folded into GRAM-012, so the committed grammar has
          none and SUPPORT_PRECEDENCE is empty; the mechanism stays for the dialect.
        - the lexical token table (keywords / operators / punctuation)
        - the rule-name index (every production, its page and its Doc ID)
        - the syntax-highlighting groups

Output is deterministic: sorted keys, fixed group order, no timestamps, no randomness.

Usage:
    python3 tools/gen_grammar.py                  # write src/frontend/grammar.ts
    python3 tools/gen_grammar.py --check          # exit 1 if src/frontend/grammar.ts is stale
    python3 tools/gen_grammar.py --out PATH       # write somewhere else
    python3 tools/gen_grammar.py --grammar PATH   # read another grammar file

Exit codes: 0 ok, 1 stale output (--check), 2 the grammar file is invalid.
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GRAMMAR = ROOT / "grammar" / "setu.ebnf"
TABLES = ROOT / "src" / "frontend" / "grammar.ts"

HEADER = "// generated from grammar/setu.ebnf — do not edit"
GRAMMAR_VERSION = "0.1"

# `(* @page lexical.md — GRAM-001 *)`, `(* @support *)`, `(* @prec *)`, `(* @end *)`
RE_PAGE = re.compile(r"^\(\*\s*@page\s+(\S+)(?:\s+—\s+([A-Z]+-\d+))?.*?\*\)\s*$")
RE_SUPPORT = re.compile(r"^\(\*\s*@support\b.*?\*\)\s*$")
RE_PREC = re.compile(r"^\(\*\s*@prec\s*\*\)\s*$")
RE_TEXT = re.compile(r"^\(\*\s*@text\s*\*\)\s*$")
RE_END = re.compile(r"^\(\*\s*@end\s*\*\)\s*$")
RE_RULE = re.compile(r"^([a-z][A-Za-z0-9_]*)\s*=(.*)$")
RE_PREC_LINE = re.compile(r"^prec\s+(\d+)\s+(.+?)\s*$")
RE_NOTE = re.compile(r"^(.*?)\s*\(([^()]*)\)\s*$")

TERMINAL = re.compile(r"'([^']*)'")
NONTERMINAL = re.compile(r"[a-z][A-Za-z0-9_]*")
WORD_TERMINAL = re.compile(r"^[a-z][a-z0-9_]*$")
OPERATOR_TERMINAL = re.compile(r"^[+\-*/%<>=!&|^~.?]+$")


class GrammarError(Exception):
    """The grammar file cannot be used."""


# --------------------------------------------------------------------------- parse


def tokenize(text: str, where: str) -> list[tuple[str, str]]:
    """Split a production body into (kind, value) tokens."""
    tokens: list[tuple[str, str]] = []
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if ch.isspace():
            i += 1
            continue
        if text.startswith("(*", i):
            end = text.find("*)", i + 2)
            if end < 0:
                raise GrammarError(f"{where}: unterminated comment")
            i = end + 2
            continue
        if ch == "'":
            m = TERMINAL.match(text, i)
            if not m:
                raise GrammarError(f"{where}: unterminated terminal")
            tokens.append(("term", m.group(1)))
            i = m.end()
            continue
        if ch == "?":
            end = text.find("?", i + 1)
            if end < 0:
                raise GrammarError(f"{where}: unterminated special sequence")
            tokens.append(("special", text[i + 1:end].strip()))
            i = end + 1
            continue
        if text.startswith("...", i):
            tokens.append(("term", "..."))
            i += 3
            continue
        if ch in "|(){}[]+":
            tokens.append(("punct", ch))
            i += 1
            continue
        m = NONTERMINAL.match(text, i)
        if m:
            tokens.append(("nt", m.group(0)))
            i = m.end()
            continue
        raise GrammarError(f"{where}: unexpected character {ch!r}")
    return tokens


def parse_body(tokens: list[tuple[str, str]], where: str):
    """Parse a production body into a small AST."""
    pos = 0

    def peek():
        return tokens[pos] if pos < len(tokens) else None

    def parse_alt():
        nonlocal pos
        branches = [parse_seq()]
        while peek() == ("punct", "|"):
            pos += 1
            branches.append(parse_seq())
        return ("alt", branches) if len(branches) > 1 else branches[0]

    def parse_seq():
        nonlocal pos
        items = []
        while True:
            tok = peek()
            if tok is None or tok in (("punct", "|"), ("punct", ")"), ("punct", "}"), ("punct", "]")):
                break
            items.append(parse_item())
        if not items:
            raise GrammarError(f"{where}: empty alternative")
        return ("seq", items) if len(items) > 1 else items[0]

    def parse_item():
        nonlocal pos
        node = parse_atom()
        while peek() == ("punct", "+"):
            pos += 1
            node = ("plus", node)
        return node

    def parse_atom():
        nonlocal pos
        tok = peek()
        if tok is None:
            raise GrammarError(f"{where}: production ends early")
        kind, value = tok
        if kind == "term":
            pos += 1
            return ("term", value)
        if kind == "special":
            pos += 1
            return ("special", value)
        if kind == "nt":
            pos += 1
            return ("nt", value)
        if kind == "punct" and value in "({[":
            closing = {"(": ")", "{": "}", "[": "]"}[value]
            pos += 1
            inner = parse_alt()
            if peek() != ("punct", closing):
                raise GrammarError(f"{where}: missing {closing!r}")
            pos += 1
            return {"(": ("group", inner), "{": ("rep", inner), "[": ("opt", inner)}[value]
        raise GrammarError(f"{where}: unexpected token {value!r}")

    node = parse_alt()
    if pos != len(tokens):
        raise GrammarError(f"{where}: trailing input after production")
    return node


def walk(node, out: dict) -> None:
    kind = node[0]
    if kind == "nt":
        out.setdefault(node[1], 0)
        out[node[1]] += 1
    elif kind == "term":
        out.setdefault(("term", node[1]), 0)
        out[("term", node[1])] += 1
    elif kind in ("alt",):
        for branch in node[1]:
            walk(branch, out)
    elif kind == "seq":
        for item in node[1]:
            walk(item, out)
    elif kind in ("rep", "opt", "group", "plus"):
        walk(node[1], out)


class Rule:
    def __init__(self, name: str, body: str, page: str, doc_id: str, line: int):
        self.name = name
        self.body = body
        self.page = page
        self.doc_id = doc_id
        self.line = line
        self.ast = None


class Grammar:
    def __init__(self):
        self.rules: dict[str, Rule] = {}
        self.pages: list[tuple[str, str]] = []
        self.precedence: list[dict] = []
        self.precedence_support: list[dict] = []
        self.terminals: set[str] = set()


def load(path: Path) -> Grammar:
    try:
        raw = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise GrammarError(f"cannot read grammar file {path}: {exc}") from exc

    grammar = Grammar()
    page, doc_id = "", ""
    mode = "top"
    current: Rule | None = None
    in_comment = False
    # rows of the @prec block being read: the first block is GRAM-012's (operators.md),
    # every later one (they would live in the @support section) is a support table of its own
    prec_rows: list[dict] = grammar.precedence

    for lineno, line in enumerate(raw.splitlines(), 1):
        stripped = line.strip()
        where = f"{path.name}:{lineno}"

        if mode == "prec":
            if RE_END.match(stripped):
                mode = "top"
                continue
            if not stripped:
                continue
            m = RE_PREC_LINE.match(stripped)
            if not m:
                raise GrammarError(f"{where}: expected a 'prec <n> ...' line, got {stripped!r}")
            level = int(m.group(1))
            rest = m.group(2)
            note = ""
            note_match = RE_NOTE.match(rest)
            if note_match:
                rest, note = note_match.group(1), note_match.group(2).strip()
            operators = rest.split()
            if not operators:
                raise GrammarError(f"{where}: precedence level {level} has no operators")
            prec_rows.append({
                "level": level,
                "operators": operators,
                "note": note,
                "associativity": "right" if "right associative" in note else "left",
            })
            continue

        if mode == "text":
            if RE_END.match(stripped):
                mode = "top"
            continue

        if in_comment:
            if stripped.endswith("*)"):
                in_comment = False
            continue

        if RE_PAGE.match(stripped):
            m = RE_PAGE.match(stripped)
            page, doc_id = m.group(1), (m.group(2) or "")
            grammar.pages.append((page, doc_id))
            current = None
            continue
        if RE_SUPPORT.match(stripped):
            page, doc_id = "supporting", ""
            current = None
            continue
        if RE_PREC.match(stripped):
            page, doc_id = page or "", doc_id
            mode = "prec"
            prec_rows = grammar.precedence if not grammar.precedence else grammar.precedence_support
            current = None
            continue
        if RE_TEXT.match(stripped):
            mode = "text"
            current = None
            continue
        if stripped.startswith("(*"):
            if not stripped[2:].rstrip().endswith("*)"):
                in_comment = True
            current = None
            continue

        if not stripped:
            current = None
            continue

        m = RE_RULE.match(line)
        if m:
            name, body = m.group(1), m.group(2).strip()
            if name in grammar.rules:
                raise GrammarError(
                    f"{where}: rule {name!r} is defined twice "
                    f"(first at line {grammar.rules[name].line})"
                )
            current = Rule(name, body, page, doc_id, lineno)
            grammar.rules[name] = current
            continue

        if current is not None and (stripped.startswith("|") or not stripped.startswith("(*")):
            current.body = current.body + " " + stripped
            continue

        raise GrammarError(f"{where}: cannot read line {stripped!r}")

    for rule in grammar.rules.values():
        where = f"{path.name}:{rule.line} rule {rule.name!r}"
        rule.ast = parse_body(tokenize(rule.body, where), where)
        seen: dict = {}
        walk(rule.ast, seen)
        for key in seen:
            if isinstance(key, tuple):
                grammar.terminals.add(key[1])

    validate(grammar)
    return grammar


def validate(grammar: Grammar) -> None:
    """Every nonterminal a production references must have a production of its own."""
    undefined: dict[str, list[str]] = {}
    for name in sorted(grammar.rules):
        rule = grammar.rules[name]
        seen: dict = {}
        walk(rule.ast, seen)
        for key in seen:
            if isinstance(key, str) and key not in grammar.rules:
                undefined.setdefault(key, []).append(name)

    if undefined:
        lines = ["error: undefined nonterminal in grammar/setu.ebnf"]
        for missing in sorted(undefined):
            for user in sorted(undefined[missing]):
                lines.append(f"  undefined nonterminal '{missing}' referenced by rule '{user}'")
        lines.append(f"{len(undefined)} undefined nonterminal(s); add the rule or fix the reference")
        raise GrammarError("\n".join(lines))

    levels = [row["level"] for row in grammar.precedence]
    if not levels:
        raise GrammarError("error: grammar/setu.ebnf has no precedence table (@prec block)")
    if levels != list(range(1, len(levels) + 1)):
        raise GrammarError(
            f"error: precedence levels must be 1..{len(levels)} in order, got {levels}"
        )

    # the support table (a second @prec block, in the @support section) numbers its own
    # levels from 1, tightest first, the same way the GRAM-012 block does
    support_levels = [row["level"] for row in grammar.precedence_support]
    if support_levels != list(range(1, len(support_levels) + 1)):
        raise GrammarError(
            "error: support precedence levels must be 1..%d in order, got %s"
            % (len(support_levels), support_levels)
        )


# -------------------------------------------------------------------------- render


def ts_string(value: str) -> str:
    out = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
    return f'"{out}"'


def ts_list(values, indent: str) -> str:
    if not values:
        return "[]"
    inner = ", ".join(ts_string(v) for v in values)
    return f"[{inner}]"


def classify(terminal: str) -> str:
    if WORD_TERMINAL.match(terminal):
        return "keyword"
    if OPERATOR_TERMINAL.match(terminal):
        return "operator"
    return "punctuation"


HIGHLIGHT_RULE_GROUPS = [
    ("comment", ("comment",)),
    ("string", ("string",)),
    ("number", ("int", "float")),
    ("identifier", ("ident",)),
    ("type", ("type", "fnType", "union", "generic")),
]


def render(grammar: Grammar) -> str:
    # the token table covers every terminal the grammar mentions, including the
    # operators that appear only in the precedence tables (GRAM-012 and its support addendum)
    every = set(grammar.terminals)
    for row in grammar.precedence:
        every.update(row["operators"])
    for row in grammar.precedence_support:
        every.update(row["operators"])
    terminals = sorted(every)
    keywords = [t for t in terminals if classify(t) == "keyword"]
    operators = [t for t in terminals if classify(t) == "operator"]
    punctuation = [t for t in terminals if classify(t) == "punctuation"]

    out: list[str] = []
    out.append(HEADER)
    out.append(f"// Setu grammar v{GRAMMAR_VERSION} — regenerate with: python3 tools/gen_grammar.py")
    out.append("")
    out.append(f"export const GENERATED_FROM = {ts_string('grammar/setu.ebnf')} as const;")
    out.append(f"export const GRAMMAR_VERSION = {ts_string(GRAMMAR_VERSION)} as const;")
    out.append("")

    out.append("/** Associativity of a precedence level: the plan states 'right associative' for one level. */")
    out.append('export type Associativity = "left" | "right";')
    out.append("")
    out.append("/** One level of the GRAM-012 operator precedence table. */")
    out.append("export interface PrecedenceLevel {")
    out.append("  readonly level: number;")
    out.append("  readonly operators: readonly string[];")
    out.append("  readonly associativity: Associativity;")
    out.append('  /** The parenthesised note in the plan table, "" when the plan gives none. */')
    out.append("  readonly note: string;")
    out.append("}")
    out.append("")
    out.append("export const PRECEDENCE: readonly PrecedenceLevel[] = [")
    for row in grammar.precedence:
        out.append(
            "  { level: %d, operators: %s, associativity: %s, note: %s },"
            % (row["level"], ts_list(row["operators"], ""), ts_string(row["associativity"]), ts_string(row["note"]))
        )
    out.append("];")
    out.append("")
    if grammar.precedence_support:
        out.append("/** The parser's operator precedence table, tightest first: a second @prec block the")
        out.append(" *  @support section carries beside the GRAM-012 table. It names the operators the parser")
        out.append(" *  implements but GRAM-012 does not, and it supersedes PRECEDENCE where the two differ. */")
    else:
        out.append("/** The parser's operator precedence table where it differs from GRAM-012: the second @prec")
        out.append(" *  block an @support section carries. Empty here: the AUDIT-P3 precedence addendum was")
        out.append(" *  folded into GRAM-012 (operators.md) on 2026-12-26, so PRECEDENCE is the parser's table. */")
    out.append("export const SUPPORT_PRECEDENCE: readonly PrecedenceLevel[] = [")
    for row in grammar.precedence_support:
        out.append(
            "  { level: %d, operators: %s, associativity: %s, note: %s },"
            % (row["level"], ts_list(row["operators"], ""), ts_string(row["associativity"]), ts_string(row["note"]))
        )
    out.append("];")
    out.append("")

    out.append("/** Lexical token table: terminals that are lowercase words. */")
    out.append(f"export const KEYWORDS: readonly string[] = {ts_list(keywords, '')};")
    out.append("")
    out.append("/** Lexical token table: terminals made only of operator characters. */")
    out.append(f"export const OPERATORS: readonly string[] = {ts_list(operators, '')};")
    out.append("")
    out.append("/** Lexical token table: every other terminal (brackets, separators, sigils). */")
    out.append(f"export const PUNCTUATION: readonly string[] = {ts_list(punctuation, '')};")
    out.append("")
    out.append("export interface TokenTable {")
    out.append("  readonly keywords: readonly string[];")
    out.append("  readonly operators: readonly string[];")
    out.append("  readonly punctuation: readonly string[];")
    out.append("}")
    out.append("")
    out.append("export const TOKENS: TokenTable = { keywords: KEYWORDS, operators: OPERATORS, punctuation: PUNCTUATION };")
    out.append("")

    out.append("/** Rule-name index: every production in the grammar file, sorted by name. */")
    out.append("export interface RuleEntry {")
    out.append("  readonly name: string;")
    out.append("  /** The grammar page the rule block comes from; 'supporting' for the v0.1 completion rules. */")
    out.append("  readonly page: string;")
    out.append("  /** The page's Doc ID (GRAM-0NN), or \"\" when the rule has no page of its own. */")
    out.append("  readonly docId: string;")
    out.append("}")
    out.append("")
    out.append("export const RULES: readonly RuleEntry[] = [")
    for name in sorted(grammar.rules):
        rule = grammar.rules[name]
        out.append(
            "  { name: %s, page: %s, docId: %s },"
            % (ts_string(rule.name), ts_string(rule.page), ts_string(rule.doc_id))
        )
    out.append("];")
    out.append("")

    out.append("/** Syntax-highlighting groups, derived from the token table and the rule names. */")
    out.append("export interface HighlightGroup {")
    out.append("  readonly name: string;")
    out.append("  readonly terminals: readonly string[];")
    out.append("  readonly rules: readonly string[];")
    out.append("}")
    out.append("")
    out.append("export const HIGHLIGHT_GROUPS: readonly HighlightGroup[] = [")
    out.append("  { name: %s, terminals: %s, rules: [] }," % (ts_string("keyword"), ts_list(keywords, "")))
    out.append("  { name: %s, terminals: %s, rules: [] }," % (ts_string("operator"), ts_list(operators, "")))
    out.append("  { name: %s, terminals: %s, rules: [] }," % (ts_string("punctuation"), ts_list(punctuation, "")))
    rule_names = set(grammar.rules)
    for group_name, patterns in HIGHLIGHT_RULE_GROUPS:
        members = sorted(
            name for name in rule_names
            if any(re.search(pattern, name, re.IGNORECASE) for pattern in patterns)
        )
        out.append("  { name: %s, terminals: [], rules: %s }," % (ts_string(group_name), ts_list(members, "")))
    out.append("];")
    out.append("")
    return "\n".join(out)


# ---------------------------------------------------------------------------- main


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate src/frontend/grammar.ts from grammar/setu.ebnf")
    parser.add_argument("--check", action="store_true", help="exit 1 when the committed tables are stale")
    parser.add_argument("--grammar", type=Path, default=GRAMMAR, help="grammar file to read")
    parser.add_argument("--out", type=Path, default=TABLES, help="file to write")
    args = parser.parse_args(argv)

    try:
        grammar = load(args.grammar)
        text = render(grammar)
    except GrammarError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    out: Path = args.out
    if args.check:
        if not out.exists():
            print(f"stale: {out} does not exist; run python3 tools/gen_grammar.py", file=sys.stderr)
            return 1
        if out.read_text(encoding="utf-8") != text:
            print(f"stale: {out} does not match {args.grammar}; run python3 tools/gen_grammar.py", file=sys.stderr)
            return 1
        print(f"ok: {out} is up to date with {args.grammar}")
        return 0

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(f"wrote {out} ({len(grammar.rules)} rules, {len(grammar.precedence)} precedence levels, "
          f"{len(grammar.precedence_support)} support levels)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
