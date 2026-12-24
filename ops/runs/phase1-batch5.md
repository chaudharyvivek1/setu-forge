# Phase 1 — fifth batch (manual run, lanes paused)

**When:** 2026-12-24, after batch 4.
**Result:** 4 more phase-1 packages merged; 270 tests green; gate green.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-013 | `src/typecheck/infer.ts` — let/closure inference | typecheck/infer |
| WP-014 | `src/exhaustiveness/{matrix,check}.ts` — pattern matrix, W1006, E4031 | exhaustiveness/check |
| WP-015 | `src/traits/{table,resolve}.ts` — trait table, bounds, E3009–E3012, E3026 | traits/resolve |
| WP-016 | `src/option-result/{ergonomics,desugar}.ts` — `?`, `??`, unwrap_or, if let | option-result/ergonomics |

## Integration fix

- WP-014 and WP-016 both invented E4031–E4033. Option-result codes renumbered to
  E4034–E4036 (the plan has no code above E4030).

## Gate

- `bash tools/verify.sh` → VERIFY PASSED (270 tests, byte-identical rebuild)

## Notes / gaps

- WP-013: no generalisation; a context-less unannotated lambda parameter is E4012.
- WP-014: the plan has no code for a non-exhaustive match — E4031 is provisional.
- WP-015: E3026 (ambiguous impl) is new; impls match by type name only.
- WP-016: the parser has no `?` or `if let` node yet, so the rules are library-level.

## Ledger

- merged 28 / 150; phase 0 = 8/8, phase 1 = 20/24.
