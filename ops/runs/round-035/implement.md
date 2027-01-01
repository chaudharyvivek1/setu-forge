# implement — round 035

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.3.4
(Benchmark page) and WP-5.4.1 (Atomic type). WP-5.3.4 is in the high-risk tier (5.3, per the
brief's risk line and `ops/ROADMAP-PHASE-4-5.md`), so one package per run: WP-5.3.4 is this
run's package only; WP-5.4.1 and the rest are left for the next runs.

## WP-5.3.4 — Benchmark page (numeric)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 35)
- commit: `fe890828` on `ai/phase-4-5` (`feat(numeric): matmul scaling benchmark page` +
  `WP: WP-5.3.4`); the ledger and this report in the `chore(ledger)` commit that follows it.
  The commit was rebased onto origin twice while other lanes pushed (pool.ts / cli.ts from the
  WP-5.2.1 and WP-5.2.4 fixes); the gate was re-run on the final rebased head.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (20 of 20 checks ok; node --test 2542
  tests, 2534 pass, 0 fail, 8 skipped; determinism byte-identical rebuild
  8f2638c73a23043cb691b6a8c23861ab9370beb13ec31bd388b168a8e0bfd67f).
- files changed:
  - `tools/gen-scaling-benchmark.mjs` (new) — the generator, three modes over one JSON:
    - default: runs the WP-5.3.1 `matmulRowSplit` over a fresh `Pool.new(threads)` for 1, 2 and
      4 threads on one N = 128 f64 input (two matrices from a deterministic LCG, no
      `Math.random`), one warm-up run then the best of 3 wall-clock runs
      (`process.hrtime.bigint()`), checks each thread count's product is bit-identical to the
      single-threaded `matmul` reference, writes `docs/benchmark/matmul-scaling.json` and then
      the page from it. A failed Result or a mismatch prints to stderr and exits 1 (no E-code).
    - `--render`: re-renders the page from the recorded JSON with no timing and no pool —
      the page is a pure function of the JSON.
    - `--check`: renders in memory and exits 1 when the committed page is not that render
      (stale, missing, or the JSON lacks the 1/2/4 rows).
    - `--out <dir>`: read/write the pair in another directory (the tests use it).
    - the kernels are imported dynamically from `dist/` in run mode only, so `--check` needs no
      build.
  - `docs/benchmark/matmul-scaling.md`, `docs/benchmark/matmul-scaling.json` (new, generated) —
    the scaling table: one row per thread count with the best time, the speed-up
    (t1 / tn, 1.00 for the baseline) and "same result as single-thread: yes", the machine
    (CPU model, 1 logical core, node, platform/arch), the method and a caveat, and a Reproduce
    section. The JSON is schemaVersion 1, kind `matmul-scaling`: size, runs, machine, the
    reference bestMs and the three rows.
  - `docs/benchmark/README.md` — two table rows (the page and its JSON), links resolve.
  - `tools/verify.sh` — the gate right after the real-program benchmark step:
    `node tools/gen-scaling-benchmark.mjs --check`.
  - `CHANGELOG.md` — one line under Unreleased.
  - `tests/benchmark/matmul-scaling.test.ts` (new) — the acceptance test, 3 cases:
    1. "scaling page: the committed results are a 1, 2, 4 thread table" — exactly the thread
       counts 1, 2, 4, each with a positive time and a speed-up equal to round(t1 / tn, 2),
       each `matchesReference: true`;
    2. "scaling page: regenerates from results" — the acceptance test: a real run into a temp
       dir (`--out`) gives one row per thread count with a time and a speed-up per row, and
       deleting the page and re-running `--render` restores the committed page byte for byte;
    3. "scaling page: --check passes on the committed page and fails on an edited one" —
       exit 0 on the committed page, exit 1 on an edited copy in a temp dir.
- failing test first: the test file was written and run before the generator and the page
  existed — `node --test dist/tests/benchmark/matmul-scaling.test.js` failed 3 of 3 (the
  generator missing: `Cannot find module .../tools/gen-scaling-benchmark.mjs`, ENOENT on the
  committed page and JSON); after the generator and the generated pair were added, 3 of 3 pass
  (~0.7 s).
- reading recorded (brief §7, open):
  - page path: `docs/benchmark/matmul-scaling.md` + `.json`, the same directory as the other
    benchmark pages (`docs/benchmark` is the only one `check_docs_extra.py` reads);
  - timing: fixed N = 128, one warm-up, best of 3 wall-clock runs, fresh pool per thread
    count, machine spec recorded beside the table; the check is a gate in `verify.sh` that
    reads the recorded JSON and never re-times, so it cannot flake on a loaded machine;
  - only 1, 2 and 4 (the scope line); the pool's default core count (WP-5.2.3) is not a row.
- measured, not claimed: the generating machine has 1 logical core and the pool sends each
  task as source, so the committed table reads 1t 3.63 ms x1.00, 2t 3.49 ms x1.04,
  4t 4.09 ms x0.89 — no speed-up on that machine. The page states that as measured, makes no
  speed-up claim, and its caveat says the numbers are indicative; re-running the default mode
  on a multi-core machine before any claim is drawn is the next step, not a blocker.

## Notes for the next lane

- WP-5.4.1 (Atomic type) is the next `briefed` package (medium risk, 5.4); WP-5.4.2 - WP-5.5.4
  remain `briefed`. WP-4.5.3, WP-5.2.1 and WP-5.2.4 were in needs-fix/fix rounds in other lanes.
- `docs/benchmark/README.md`'s intro sentence still calls the directory the token benchmark
  reports; only the two rows were added (not in the brief's files to touch).
