# Phase 0 — complete (manual run, lanes paused)

**When:** 2026-12-24, lanes paused at 16:45 IST and resumed later.
**Result:** all 8 phase-0 work packages merged into `main`; 37 tests green; gate green.

## Merged

| WP | What landed | Tests |
|---|---|---:|
| WP-001 | `grammar/setu.ebnf`, `tools/gen_grammar.py`, generated `src/frontend/grammar.ts` | grammar |
| WP-002 | `src/frontend/token.ts`, `lexer.ts` (E10xx), fixtures | lexer |
| WP-003 | `src/frontend/parser.ts`, `cst.ts` (expressions, statements) | parser |
| WP-004 | parser: declarations, types, patterns (E2005–E2012, E2021, E2022) | parser-decls |
| WP-005 | `cst-builder.ts`, CST losslessness property (T-006) | cst |
| WP-006 | `doc.ts`, `formatter.ts`, round-trip property (T-007) | formatter |
| WP-007 | `ast.ts`, `cst-to-ast.ts` (typed AST, lowering) | cst-to-ast |
| WP-008 | `module-graph.ts`, `import-resolver.ts` (E3004–E3007) | import-resolver |

## How it ran

Sub-agents in parallel, one per package, disjoint file ownership:
WP-004 + WP-005 → then WP-006 + WP-007 + WP-008 (WP-004 test recovery in parallel).
Each returned a tar.gz with repo-relative paths; the orchestrator applied, verified and committed.

## Gate

- `bash tools/verify.sh` → VERIFY PASSED (37 tests, byte-identical rebuild)
- `node --test dist/tests/` → 37 pass, 0 fail

## Known gaps and bugs (recorded, not hidden)

- **Lexer (WP-002)**: no `@` token → `ident '@' pat` (atPat) cannot be written in a fixture;
  trailing trivia at EOF and a leading BOM are dropped; unlexable text vanishes.
- **Parser (WP-003/004)**: a match arm whose pattern starts with `(` or `[` directly after an
  arm whose body is a plain expression on the previous line reports E2001 (newline read as a
  call continuation). Fixtures avoid the shape; the bug is open.
- **WP-007**: no catalogue E-code for "malformed node" / "missing required clause" — E2901 /
  E2902 used pending a decision.
- **WP-008**: grammar v0.1 has no item-list import syntax; item requests come from use sites.
- **Plan text**: master plan section 24 phase counts disagree with the 150 WP pages (recorded
  in cycle-001 report).

## Ledger

- merged 8 / 150; phase 0: 8/8 merged.
- next: phase 1 — WP-009 (name resolution and symbol table).
