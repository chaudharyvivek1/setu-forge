# Gap closure — batch 5

**When:** 2026-12-26. **Gate:** 2,136 tests (6 skipped), VERIFY PASSED.

| Gap | What landed |
|---|---|
| GAP-14 | `defer` on the JS target: the block body becomes `try { … } finally { …deferred, LIFO… }`, so it runs on normal exit, `return` and `throw`. The last construct the JS backend refused is gone; two defer error-corpus cases are deleted (228 → 226). |
| GAP-15 | Catalogue pages for E2901, E2902, E2903, E4027, E4032 (304 → 309 pages). The two range-pinning catalogue tests were relaxed to their own families. |

## Still open

- list patterns in the SIR lowering (SIR-LOWER-UNSUPPORTED)
- 12 backends are structural-check-only in CI (no toolchain)
- 186 plan codes have no page (E41xx, E70xx, E80xx, parts of others)
- no `break`/`continue` statement in the language yet
