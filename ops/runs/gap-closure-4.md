# Gap closure — batch 4

**When:** 2026-12-26. **Gate:** 2,126 tests (6 skipped), VERIFY PASSED.

| Gap | What landed |
|---|---|
| GAP-8 | `match` and enum variants work on the JavaScript target: a comma between arms parses, `C.Red` / `C.Circle(2.5)` type as the enum, the backend emits an if-chain over the enum tag, exhaustiveness is unchanged (E4031). |
| GAP-10 | List literals lower to SIR: `list_new` + `list_push` (both real IR opcodes). |

## Integration notes

GAP-8's agent ran out of time before returning its archive; the files came back loose and the
corpus fallout was finished here: the error-corpus `e8902-match-expression` case is deleted
(229 → 228 cases), the three edge-corpus match cases are run cases, the runner's
`05-reject-unsupported` fixture now uses `defer`, the pipeline test uses `defer`, and the
backend matrix and teaching set were regenerated.

## Still open

- `defer` is the one construct the JS backend still refuses (E8902)
- list *patterns* are still SIR-LOWER-UNSUPPORTED
- 12 backends are structural-check-only in CI
- E29xx / E4027 / E4032 have no catalogue page
