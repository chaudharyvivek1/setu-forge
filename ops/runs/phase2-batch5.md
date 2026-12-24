# Phase 2 — batch 5: phase 2 complete

**When:** 2026-12-24. **Gate:** 632 tests, VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-043 | `src/benchmark/report.ts`, `docs/benchmark/token-benchmark-v1.md` | benchmark/report |
| WP-112 | `setuc ledger add|verify|status` (src/cli.ts) | cli-ledger |
| WP-113 | `src/ledger/review-gate.ts` — unmatched changes | ledger/review-gate |
| WP-118 | `src/gates/{runner,compile-gate}.ts` | gates/runner |
| WP-126 | `src/summary/stale-detector.ts` | summary/stale-detector |

## Notes

- WP-043: measured 43.6% token saving on 3 fixture tasks — below the plan's 55% claim (which
  covers five mechanisms; v1 measures the module summary only). Report says so.
- WP-112: no `apply`/`fail` subcommand yet (a CLI-added line stays `planned`).
- WP-113: overlap matching; no CLI wiring.
- WP-118: gates synchronous; no warning-only fixture.
- WP-126: `stale` also covers no-source-hash / schema-mismatch (reason distinguishes).

## Ledger

- merged 54 / 150; phase 0 = 8/8, phase 1 = 24/24, phase 2 = 22/22.
