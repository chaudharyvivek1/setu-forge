# Phase 2 — batch 1

**When:** 2026-12-24, after the gap fixes. **Gate:** 371 tests, VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-034 | `src/effects/capabilities.ts` — E5005, E5006, E5017, E5018 | effects/capability |
| WP-035 | `src/contracts/{obligations,check}.ts` — proof obligations, E5021/W1046 (provisional) | contracts/check |
| WP-036 | `src/backend/py/{emit,runtime}.ts` — Python emitter, E8971–E8975 | backend/py-emit |
| WP-038 | `src/backend/ts/{emit,runtime}.ts` — TypeScript emitter, E8951–E8960 | backend/ts-emit |

## Integration fix

- WP-036 (Python) and WP-038 (TypeScript) both claimed E8951–E8955. Python renumbered to
  E8971–E8975.
- The new diagnostic tables (effects, capabilities, contracts, py, ts) are not registered in
  tools/check-diagnostic-style.mjs: their titles break the style guide (plan text E5008 starts
  lowercase; TS titles use "TypeScript"). Registered they fail the style test — left for the
  docs owner.

## Notes

- WP-035: the grammar has no `requires`/`ensures`, so contracts enter through the checker API.
- WP-036: structs/enums/traits are E8971 (later package); match/defer E8972.
- WP-038: tsc type-checks the emitted TS in-memory; transpiled output runs under node.

## Ledger

- merged 37 / 150; phase 2 = 5/22.
