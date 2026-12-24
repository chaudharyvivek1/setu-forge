# Phase 1 — fourth batch (manual run, lanes paused)

**When:** 2026-12-24, after batch 3.
**Result:** 4 more phase-1 packages merged; 229 tests green; gate green.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-012 | `src/typecheck/decls.ts` — declarations and generics checker (E4010, E4011, E4024, E3016, E3013, E3015, E2033) | typecheck/decls |
| WP-028 | `src/backend/js/modules.ts` — module layout + ES import/export (E8909–E8911) | backend/js-modules |
| WP-031 | `tests/fixtures/corpus/core/` — 200 run cases | conformance/corpus-core |
| WP-032 | `tests/fixtures/corpus/errors/` — 209 reject cases (54 codes) | conformance/corpus-errors |

## Gate

- `bash tools/verify.sh` → VERIFY PASSED (229 tests, byte-identical rebuild)

## Notes / gaps

- WP-012: duplicate generic parameter also reported as E3003 by name resolution; bounds not
  checked at call sites; impl completeness not checked.
- WP-028: runtime shim inlined per file; structs/enums/consts cannot be exported (HIR carries
  visibility on functions only); no stdlib module package yet.
- WP-031: cases cover what the JS backend runs today (no match/try/list literals/impl).
- WP-032: the conformance runner does not run the name resolver or type checker, so E30xx /
  E40xx cannot be produced as a primary code yet — needs a change to src/conformance/runner.ts.
  Effect diagnostics (E2033/E2034) are not emitted by any pass.

## Ledger

- merged 24 / 150; phase 0 = 8/8, phase 1 = 16/24.
