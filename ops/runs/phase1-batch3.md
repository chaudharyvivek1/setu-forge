# Phase 1 — third batch (manual run, lanes paused)

**When:** 2026-12-24, after batch 2.
**Result:** 4 more phase-1 packages merged; 195 tests green; gate green.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-011 | `src/typecheck/{check,env,view,diagnostics}.ts` — expression type checker, E40xx | typecheck/check |
| WP-027 | `src/backend/js/` — structs, enums, Option/Result, runtime shim | backend/js-types |
| WP-029 | `src/sourcemap/sourcemap.ts` — Source Map v3, VLQ | sourcemap/sourcemap |
| WP-030 | `src/conformance/{corpus,runner,cli}.ts` — corpus format + runner | conformance/runner |

## Gate

- `bash tools/verify.sh` → VERIFY PASSED (195 tests, byte-identical rebuild)

## Notes / gaps

- WP-011: declaration/generic checking is WP-012; no flow analysis for missing return.
- WP-027: `match` still E8902; `?` not parsed; impl/trait E8901; two new codes E8907/E8908.
- WP-029: emitter carries no positions yet — the map is built from a line table; wiring is the
  follow-up.
- WP-030: one backend only (divergence tested synthetically); exit codes limited to 0/1.

## Ledger

- merged 20 / 150; phase 0 = 8/8, phase 1 = 12/24.
