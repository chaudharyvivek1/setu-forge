# WP-5.3.4 verify

- **Package:** WP-5.3.4 — Benchmark page (numeric, phase 5, risk high)
- **Branch:** `ai/phase-4-5` @ 696630f6 (gate run here)
- **Implementing commit:** fe890828 (`feat(numeric): matmul scaling benchmark page`); pre-change
  base 7ed8389c (fe890828^)
- **Verified:** 2027-01-01, round 035, verify lane
- **Acceptance test:** `tests/benchmark/matmul-scaling.test.ts` — "scaling page: regenerates
  from results" (3 cases)

```
WP-5.3.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/benchmark/matmul-scaling.test.ts at 7ed8389c (fe890828^, worktree, head test
          copied in) -> fail (as expected): npx tsc exit 0; no tools/gen-scaling-benchmark.mjs
          and no docs/benchmark/matmul-scaling.md; node --test exit 1, 3 tests / 0 pass / 3 fail,
          first `not ok 1 - scaling page: the committed results are a 1, 2, 4 thread table`,
          error `ENOENT: no such file or directory, open '.../docs/benchmark/matmul-scaling.json'`
  after:  tests/benchmark/matmul-scaling.test.ts at head 696630f6 -> pass (exit 0, 3 tests /
          3 pass / 0 fail)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI
          command; gate check `node tools/gen-scaling-benchmark.mjs --check` -> exit 0,
          `matmul scaling page is current (N=128: 1t 3.63ms x1.00, 2t 3.49ms x1.04, 4t 4.09ms x0.89)`
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 696630f6

One sandbox call, wall clock 4 m 03 s, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and
no `GATE FAILED`. Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent;
docs outside the plan consistent; docs site links; public site; HEAD authored as the owner;
ledger valid; tsc --noEmit; tsc build; node --test (2542 tests, 2534 pass, 0 fail, 8 skipped);
fleet owner check; fleet metrics; diagnostic style + the three catalogue sync checks;
real-program token benchmark; matmul scaling page in sync (WP-5.3.4); determinism —
byte-identical rebuild 8f2638c73a23043cb691b6a8c23861ab9370beb13ec31bd388b168a8e0bfd67f.
(`npm install` had been run before the gate call.)

## Before / after evidence

- **Before:** worktree at 7ed8389c (fe890828^) with the head's
  `tests/benchmark/matmul-scaling.test.ts` copied in. `npx tsc -p tsconfig.json --noEmit` ->
  exit 0, `npx tsc -p tsconfig.json` -> exit 0. `tools/gen-scaling-benchmark.mjs` and
  `docs/benchmark/matmul-scaling.md` do not exist at base. `node --test
  dist/tests/benchmark/matmul-scaling.test.js` -> exit 1, `# tests 3 / # pass 0 / # fail 3`,
  first `not ok 1 - scaling page: the committed results are a 1, 2, 4 thread table`, error
  `ENOENT: no such file or directory, open '/scratch/work/wt-534/docs/benchmark/matmul-scaling.json'`.
- **After:** on ai/phase-4-5 @ 696630f6, `node --test dist/tests/benchmark/matmul-scaling.test.js`
  -> exit 0, `# tests 3 / # pass 3 / # fail 0`: "scaling page: the committed results are a 1, 2,
  4 thread table", "scaling page: regenerates from results" (delete the page, re-run the
  generator, byte-identical), "scaling page: --check passes on the committed page and fails on
  an edited one".
- **Files:** `tools/gen-scaling-benchmark.mjs` (new, with `--check` wired into tools/verify.sh),
  `docs/benchmark/matmul-scaling.md` and `docs/benchmark/matmul-scaling.json` (generated),
  `docs/benchmark/README.md` one table row, `tests/benchmark/matmul-scaling.test.ts` (new),
  `CHANGELOG.md` one line. `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). The brief names no CLI command.
- `node tools/gen-scaling-benchmark.mjs --check` -> exit 0, `matmul scaling page is current
  (N=128: 1t 3.63ms x1.00, 2t 3.49ms x1.04, 4t 4.09ms x0.89)`.
- Page `docs/benchmark/matmul-scaling.md`: 1/2/4 thread rows, best time and speed-up per row,
  same result as single-thread = yes on every row; machine section records the host.

## Scope check

- Out of scope, untouched: row-split kernel (WP-5.3.1), chunk sizing (WP-5.3.2), reduction
  (WP-5.3.3), pool and `-t` flag (WP-5.2.x), token benchmark pages, any plan document.

## Verdict

**verified** — gate green, fails-before (no generator, no page, ENOENT) / passes-after proven,
page regenerates from results.
