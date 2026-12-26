# Audit fixes — batch 1 (from docs/audit/REPOSITORY_AUDIT.md)

**When:** 2026-12-26. **Gate:** 2,195 tests (2,189 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix | Commit |
|---|---|---|
| P1 — Python conformance 197/200 | `%` on ints lowers to a `__setu.mod` helper that truncates like JavaScript (`-7 % 3` → -1); a lambda with a block body and a nested if-expression are hoisted to helper `def`s. Core corpus: **js 200/200, py 200/200**, ts compile-only. | `ff91171` |
| P2 — `impl` / `agent` not emitted by the JS backend | `impl` methods become `__setu.method(P, "get", function (self) { … })` on the struct prototype; a `self`-less method is an associated function on the factory (`Point.origin()`) and type-checks; an `agent` block becomes a frozen module-level descriptor. Two agent error-corpus cases retired (226 → 224). | `6c49a03` |

## Still open (from the audit)

- 12 of 17 backends structural-check-only in CI
- token benchmark 43.6 % vs the 55 % claim
- 185 plan codes without a catalogue page
- no labelled `break`/`continue`; parameters assignable

# Audit fixes — batch 2

**When:** 2026-12-26. **Gate:** 2,207 tests (2,201 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| P2 — 185 plan codes had no catalogue page | the catalogue generator reads the plan's pages and writes the missing 185, each marked **not implemented in this compiler**; the catalogue is 310 → **495 pages**, every plan code has a page, `--check` in the gate |
| P2 — no labelled `break`/`continue` | `outer: for …` / `outer: while …` with `break outer` and `continue outer`; E3020 "Label not found" and E3021 "Duplicate label" (the plan's codes); emitted by the JS backend |

## Still open (from the audit)

- 12 of 17 backends structural-check-only in CI
- token benchmark 43.6 % vs the 55 % claim
- parameters assignable; `mut self` does not parse
