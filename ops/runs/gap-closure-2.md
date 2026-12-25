# Gap closure — batch 2

**When:** 2026-12-26. **Gate:** 2,086 tests (6 skipped), VERIFY PASSED.

| Gap | What landed |
|---|---|
| GAP-2 | `setuc sir <file>` — HIR→SIR lowering in the CLI: `--passes const-fold,cse,…`, `--verify`, `--format text\|json` |
| GAP-4 | `src/conformance/multi-target.ts` — the core corpus on three targets: js 200/200, py 171/200 (29 real failures: E8971 ×26, E8972 ×2, and `-7 % 3` = 2 in Python), ts compile-only |
| GAP-5 | 40 record tables registered (was 11): 68 wording violations fixed, 5 deviations recorded, messages.md 288 codes / 296 records / 40 tables |
| GAP-6 | Zig E88xx pages (9) — catalogue 304 pages; families.md counts corrected |

## What the multi-target run found

Python's `%` is floored, JavaScript's is truncated: `-7 % 3` prints 2 in Python and -1 in JS.
Structs and enums are not emitted by the Python backend yet (E8971, 26 cases).

## Still open

- the SIR lowering covers the core constructs; lambdas, list patterns, effect opcodes and the
  concurrency opcodes are reported as SIR-LOWER-* diagnostics
- E29xx / E4027 / E4032 have no catalogue page (the range-pinning tests in the E1/E2 and E3/E4
  catalogue suites reject them)
- 12 backends are structural-check-only in CI (no toolchain)
