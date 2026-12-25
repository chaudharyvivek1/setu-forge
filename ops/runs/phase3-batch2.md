# Phase 3 — batch 2 (middle-end SIR passes)

**When:** 2026-12-25. **Gate:** 769 tests (1 skipped), VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-057 | `src/passes/drop.ts` — drop/defer insertion on every exit path | passes/drop |
| WP-058 | `src/passes/match-lower.ts` — decision tree over the pattern matrix | passes/match-lower |
| WP-060 | `src/passes/const-fold.ts` — folding + propagation (trap-safe) | passes/const-fold |
| WP-061 | `src/passes/{cse,dce}.ts` — available-expressions CSE, DCE | passes/cse-dce |

## Notes

- All four are library-level passes over the SIR text types; nothing wires them into a pipeline yet
  (no HIR→SIR lowering exists).
- `add` is effectful in the instruction table (overflow trap), so CSE/DCE skip it and const-fold
  folds it only when it proves no trap.
- WP-057 adds SIR-DROP-* codes; WP-058 reuses W1006 for an unreachable arm.

## Ledger

- merged 62 / 150; phase 3 = 8/44.
