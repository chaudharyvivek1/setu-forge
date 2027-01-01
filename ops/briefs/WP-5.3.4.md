# Brief — WP-5.3.4: Benchmark page

**Package:** WP-5.3.4 · area numeric · phase 5 · estimate 1 engineer-day · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.3.4.md (added on main by `eff2daae`, round 13; not yet on ai/phase-4-5).
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md, docs/benchmark/README.md (WP-043), tools/gen-benchmark-report.mjs and tools/gen-real-program-benchmark.mjs (the generator pattern), seed.

## 1. Goal
The scaling table for 1, 2 and 4 threads.

Branch mission (plan page): "Split the output rows of matmul across the pool, with the same
numeric result as the single-threaded kernel."
Seed dependencies: 3.2, 5.2. Seed metric: Pages 1. Seed acceptance: "Page regenerates from results."

## 2. Spec quotes
- "Scaling table 1, 2, 4 threads." — WP-5.3.4.md (Scope)
- "Page regenerates from results." — WP-5.3.4.md (Acceptance); "The change has a test that fails before it and passes after it."; "The docs page for the changed behaviour is updated in the same pull request."
- "The code, the test, the doc update and a changelog line." — WP-5.3.4.md (Outputs)
- "| 5.3 parallel matmul | high | WP-5.3.1 - WP-5.3.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "All of the files are output — do not edit them by hand" — docs/benchmark/README.md (this directory)
- "node tools/gen-real-program-benchmark.mjs --check    # exit 1 when the page is out of date" — tools/gen-real-program-benchmark.mjs header; verify.sh runs that --check as a gate
- "Nothing is typed in by hand." — tools/gen-benchmark-report.mjs header (the numbers come from a run)

## 3. Files to touch
- `tools/gen-scaling-benchmark.mjs` — new file: runs the WP-5.3.1/5.3.3 matmul at 1, 2 and 4 threads and writes the page + JSON; a `--check` mode that exits 1 when the page is stale, wired into tools/verify.sh beside the existing benchmark gate (verify.sh:109-111).
- `docs/benchmark/matmul-scaling.md` and `docs/benchmark/matmul-scaling.json` — new, generated; add one row to the table in docs/benchmark/README.md (check_docs_extra.py reads docs/benchmark).
- `tests/benchmark/matmul-scaling.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/benchmark/matmul-scaling.test.ts` — "scaling page: regenerates from results": the page is written by the generator from a real run (1, 2, 4 threads, one row per thread count, a time and a speed-up per row); deleting the page and re-running the generator restores it byte for byte, and `--check` exits 0 on the committed page and 1 on an edited one. No number is hand-typed. Fails before (no generator, no page), passes after. Metric: Pages 1.

## 5. Diagnostics
None. This package adds no E-code and no error type; a failed run is a non-zero exit from the generator, as tools/gen-benchmark-report.mjs does today.

## 6. Out of scope
The row-split kernel (WP-5.3.1), chunk sizing (WP-5.3.2), the reduction kernel (WP-5.3.3), the
thread pool and `-t` flag (WP-5.2.x), the token benchmark pages under docs/benchmark/ (WP-043,
WP-085), any plan document.

## 7. Open questions
- The plan page names a page and a table, not a file path or a generator. Where the page lives and what it is called are ours to pick — record the choice in the run note.
- docs/benchmark holds token-economy reports only; this is a throughput page. Same directory, or a new one (docs/benchmark is the only one check_docs_extra.py reads)?
- How is the timing taken so the numbers are comparable run to run — wall clock, best of N, a fixed input size? Is a machine spec recorded beside the table?
- Does the page need 1, 2 and 4 only, or the pool's default count (WP-5.2.3) as well?
- Is the check a gate in verify.sh (like the real-program page) or a test only? A timing gate can flake on a loaded machine — what tolerance?
- **Size:** 1 engineer-day — fits one cycle; the generator plus the verify.sh gate is the whole package.
