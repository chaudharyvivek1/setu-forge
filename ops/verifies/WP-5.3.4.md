# WP-5.3.4 verify

- **Package:** WP-5.3.4 — Benchmark page (numeric, phase 5, risk high) — re-verify after fix
  round 1
- **Branch:** `ai/phase-4-5` @ 2349bfa7 (gate run here)
- **Implementing commit:** 47961ca6 (`feat(numeric): Chunk sizing` — the scaling benchmark
  generator, page, JSON and test are carried in it; the earlier ledger hash fe890828 is not in
  history, the branch was force-updated). Fix round 1: d35f10c9 (`fix(numeric): reject --out
  with a missing directory value`). Pre-change base 8215cb18 (47961ca6^).
- **Verified:** 2027-01-02, round 038, verify lane (first verify: round 035)
- **Acceptance test:** `tests/benchmark/matmul-scaling.test.ts` — "scaling page: regenerates
  from results" (3 cases)

```
WP-5.3.4 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/benchmark/matmul-scaling.test.ts at 8215cb18 (47961ca6^, worktree, head test
          copied in) -> fail (as expected): npx tsc -p tsconfig.json --noEmit exit 0,
          npx tsc -p tsconfig.json exit 0; no tools/gen-scaling-benchmark.mjs and no
          docs/benchmark/matmul-scaling.md at base; node --test
          dist/tests/benchmark/matmul-scaling.test.js exit 1, `# tests 3 / # pass 0 / # fail 3`;
          first failure `not ok 1 - scaling page: the committed results are a 1, 2, 4 thread
          table`, error `ENOENT: no such file or directory, open
          '/scratch/work/wt-534/docs/benchmark/matmul-scaling.json'`
  after:  tests/benchmark/matmul-scaling.test.ts at head 2349bfa7 -> pass (exit 0, 3 tests /
          3 pass / 0 fail)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI
          command; `node tools/gen-scaling-benchmark.mjs --check` -> exit 0, `ok: the matmul
          scaling page is current (N=128: 1t 3.63ms x1.00, 2t 3.49ms x1.04, 4t 4.09ms x0.89)`
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 2349bfa7

One sandbox call, wall clock 4 m 03 s, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and
no `GATE FAILED`. Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent;
docs outside the plan consistent; docs site links; public site; HEAD authored as the owner;
ledger valid; tsc --noEmit; tsc build; node --test (2546 tests, 2538 pass, 0 fail, 8 skipped);
fleet owner check; fleet metrics; diagnostic style + the three catalogue sync checks;
real-program token benchmark; matmul scaling page in sync (WP-5.3.4); determinism —
byte-identical rebuild `337d769c8a6fdcfa1370538e9c1302b8bfe86971c2d8a4439dc0a6f620e37005`.
(`npm install` had been run before the gate call.)

## Before / after evidence

- **Before:** worktree at 8215cb18 (47961ca6^) with the head's
  `tests/benchmark/matmul-scaling.test.ts` copied in. `npx tsc -p tsconfig.json --noEmit` ->
  exit 0, `npx tsc -p tsconfig.json` -> exit 0. `tools/gen-scaling-benchmark.mjs` and
  `docs/benchmark/matmul-scaling.md` do not exist at base. `node --test
  dist/tests/benchmark/matmul-scaling.test.js` -> exit 1, `# tests 3 / # pass 0 / # fail 3`:
  `not ok 1 - scaling page: the committed results are a 1, 2, 4 thread table`, `not ok 2 -
  scaling page: regenerates from results`, `not ok 3 - scaling page: --check passes on the
  committed page and fails on an edited one`; first error `ENOENT: no such file or directory,
  open '/scratch/work/wt-534/docs/benchmark/matmul-scaling.json'`.
- **After:** on ai/phase-4-5 @ 2349bfa7, `node --test
  dist/tests/benchmark/matmul-scaling.test.js` -> exit 0, `# tests 3 / # pass 3 / # fail 0`:
  `ok 1 - scaling page: the committed results are a 1, 2, 4 thread table`, `ok 2 - scaling
  page: regenerates from results` (delete the page, re-run the generator, byte-identical),
  `ok 3 - scaling page: --check passes on the committed page and fails on an edited one`.
- **Fix round 1 (d35f10c9) re-checked:** `node tools/gen-scaling-benchmark.mjs --out` -> exit 1,
  `--out needs a directory: node tools/gen-scaling-benchmark.mjs --out <dir>`; `--out ""` ->
  exit 1, same message; `--out --check` -> exit 1, same message. The guard now rejects a
  missing or blank value instead of resolving it to the cwd. The documented form
  `--out <dir>` is unchanged.
- **Files:** `tools/gen-scaling-benchmark.mjs` (new, `--check` wired into tools/verify.sh),
  `docs/benchmark/matmul-scaling.md` + `docs/benchmark/matmul-scaling.json` (generated),
  `docs/benchmark/README.md` one table row, `tests/benchmark/matmul-scaling.test.ts` (new),
  `CHANGELOG.md` one line. `docs/setu-plan/**` untouched.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). The brief names no CLI command.
- `node tools/gen-scaling-benchmark.mjs --check` -> exit 0, `ok: the matmul scaling page is
  current (N=128: 1t 3.63ms x1.00, 2t 3.49ms x1.04, 4t 4.09ms x0.89)`.
- Page `docs/benchmark/matmul-scaling.md`: 1 / 2 / 4 thread rows, best time and speed-up per
  row, "same result as single-thread: yes" on every row, the single-thread reference time, the
  machine section (CPU, Node, platform) and the method section (N=128, best of 3, LCG fill).
  Regenerating rewrote the times on this loaded machine (1t 3.48ms, 2t 4.33ms x0.80, 4t 3.76ms
  x0.93) — as documented, the timings are indicative and the committed page was restored from
  git; `--check` renders from the recorded JSON, so it stays green either way.

## Scope check

- Out of scope, untouched: row-split kernel (WP-5.3.1), chunk sizing (WP-5.3.2), reduction
  (WP-5.3.3), pool and `-t` flag (WP-5.2.x), token benchmark pages, any plan document.

## Re-run at the rebased head 2f4bbcc7

The branch moved while this record was being committed: 764ea5e6 (WP-5.2.4 fix round 3, the
bug-fix lane) touched `src/cli.ts` and `src/stdlib/sync/threads.ts`, and 30bb5d10 updated
`ops/ledger.json`. The gate was run again on the rebased head 2f4bbcc7 (this record's own
commit): `bash tools/verify.sh` -> exit 0, VERIFY PASSED, 22 of 22 checks ok, node --test 2546
tests / 2538 pass / 0 fail / 8 skipped, determinism byte-identical rebuild
`5d10d376d2dc1048932b8dad4bb130658e1f7d4b95e95d45e6479aab7e0cdfd9`; `node dist/src/main.js
--version` -> `setuc 0.0.4`; `node tools/gen-scaling-benchmark.mjs --check` -> exit 0. The
acceptance tests at 2f4bbcc7: `node --test dist/tests/benchmark/matmul-scaling.test.js
dist/tests/typecheck/atomic-ordering.test.js` -> exit 0, 4 tests / 4 pass / 0 fail. The
before/after evidence above was measured against the same base commits, which the new commits
do not touch.

## Verdict

**verified** — gate green, fails-before (no generator, no page, ENOENT) / passes-after proven,
the fix-round `--out` guard rejects a missing or blank directory value, page regenerates from
results.
