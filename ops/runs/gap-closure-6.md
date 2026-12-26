# Gap closure — batch 6

**When:** 2026-12-26. **Gate:** 2,169 tests (6 skipped), VERIFY PASSED.

| Gap | What landed |
|---|---|
| GAP-17 | `break` and `continue` parse, type-check (E2013 / E2014 outside a loop) and emit in JS; `break` in a defer-holding block still runs the deferred calls |
| GAP-16 | List patterns lower to the SIR with `list_len` + `index_get` (match arms, `for [a, b] in xs`, nested, guarded) |
| GAP-18 | **A bug fixed**: `let i = 0; i = i + 1` used to compile clean and crash at runtime; it is now E4026 "Cannot mutate an immutable binding" (the plan's own record). `let mut` keeps working; a `for` variable and a `match` binding are immutable too |
| GAP-19 | `docs/guides/pitfalls.md` and the 200-example teaching set refreshed to what the compiler does now |

## Integration notes

GAP-18 and GAP-19 were cut from a base before break/continue landed, so their `check.ts` and
`diagnostics.ts` reverted it. Both files were three-way merged (no conflicts), the new test now
uses `recordOf`, and the pitfalls loops entry was corrected after the merge.

## Still open

- labelled `break outer` / loop labels do not parse
- parameters are assignable (the plan does not say a parameter is immutable)
- 12 backends are structural-check-only in CI
- 185 plan codes have no catalogue page
