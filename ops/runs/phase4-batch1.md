# Phase 4 — batch 1

**When:** 2026-12-25. **Gate:** 1365 tests (6 skipped), VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-068 | `src/ownership/check.ts` — borrow and ownership checker (E6001–E6005, E4027) | ownership/check |
| WP-069 | `src/concurrency/check.ts` — lock order cycle (E6010), send rules (E6007), await in lock (E6011) | concurrency/check |
| WP-070 | `src/async/` — async lowering to state machines | async/lower |
| WP-071 | `src/handlers/` — effect handler lowering (E5021–E5023) | handlers/lower |
| WP-072 | `src/agents/` — agent block checker (E9003, E9004, E9011, …) | agents/check |
| WP-073 | `src/tasks/` — task block and pipeline lowering | tasks/lower |

## Ledger

- merged 104 / 150; phase 4 = 6/28.
