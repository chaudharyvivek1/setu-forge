# Phase 2 — batch 2

**When:** 2026-12-24. **Gate:** 468 tests, VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-037 | `src/backend/py/runtime.ts` — Result/Option shim, combinators | backend/py-runtime |
| WP-039 | `src/backend/ts/{types,tscheck}.ts` — type emission + tsc check | backend/ts-types |
| WP-040 | `src/summary/{format,emit}.ts` — module summary JSON | summary/emit |
| WP-047 | `src/cli.ts` — check / build / run / explain | cli-commands |

## Notes

- WP-037: struct/enum lowering still E8971 (pinned by WP-036's test).
- WP-039: two real emit bugs fixed (async → Promise<T>, reserved global type names).
- WP-040: summary from AST, not typed HIR; SUM-W001..W004 local codes.
- WP-047: `setuc check --format json|sarif`, `build --target js|py|ts`, `run`, `explain`.

## Ledger

- merged 41 / 150; phase 2 = 9/22.
