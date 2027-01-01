# WP-5.3.4 review (re-review after fix round)

- **Package:** WP-5.3.4 — Benchmark page (numeric, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 0d99bbb6 — `tools/gen-scaling-benchmark.mjs` (new, 366 lines),
  `docs/benchmark/matmul-scaling.md` + `.json` (new, generated), `docs/benchmark/README.md:16-17`,
  `tests/benchmark/matmul-scaling.test.ts` (new, 3 tests), `tools/verify.sh:113-116` (the
  `--check` gate), `CHANGELOG.md:9` one line.
- **Reviewed:** 2027-01-02, round 039, review lane — with a second reviewer pass (high-risk
  tier, `ops/ROADMAP-PHASE-4-5.md` `5.3 parallel matmul = high`), plus the lane's own
  independent re-check at head
- **Prior review:** round 037 returned **BLOCK** on one blocker
  (`tools/gen-scaling-benchmark.mjs:68-72`, the `--out` guard failed open when `--out` was the
  last argument). Fix commit d35f10c9 rewrote that guard at `tools/gen-scaling-benchmark.mjs:69`.
  The package is `verified` again (round 038 verify, re-checked round 039).

## Verdict

**SHIP** — 0 blockers (the round-037 blocker is closed), 12 nits (all carried from round 037
plus two new).

## Prior blocker — closed

`tools/gen-scaling-benchmark.mjs:69` now reads
`if (outFlag !== -1 && (outFlag + 1 >= args.length || args[outFlag + 1].trim() === "" || args[outFlag + 1].startsWith("--")))`
and exits 1 with `--out needs a directory: …`. Re-run at head in an empty scratch directory:
`--render --out`, `--out`, `--render --out ""`, `--render --out "   "`, `--render --out --check`,
`--render --out --render`, `--out ""`, `--out "  "` and default-mode `--out` all exit 1 with
that message and leave no `matmul-scaling.*` behind; `--render --out <dir>` with the recorded
JSON exits 0 and writes a page byte-identical to the committed one; default-mode `--out <dir>`
exits 0 and writes both files there; `--check` on the committed pair exits 0
(`ok: the matmul scaling page is current (N=128: 1t 3.63ms x1.00, 2t 3.49ms x1.04, 4t 4.09ms x0.89)`).

## Findings (nits only)

- [nit] `tools/gen-scaling-benchmark.mjs:69` — the fix has no regression test: d35f10c9 touched
  only this line and `tests/benchmark/matmul-scaling.test.ts:133,167,191,202` pass `--out` only
  with real directories. Add a case for `--out` with no value / `""` / `"   "` / `--check`
  asserting exit 1, the message, and no `matmul-scaling.*` in the cwd.
- [nit] `tools/gen-scaling-benchmark.mjs:69` — the guard rejects a value starting with `--`
  but not a single dash: `--render --out -d` resolves to `./-d` (then fails only because that
  directory holds no JSON; in default mode it would `mkdirSync` a directory named `-d`).
  Reject `startsWith("-")` as well.
- [nit] `tools/gen-scaling-benchmark.mjs:64-67` — unknown flags are ignored and fall through to
  the default action, so `--help` or a typo (`--chekc`) re-runs the benchmark and overwrites
  the committed pair with fresh timings. Accept the three known flags plus the `--out` value,
  else exit 1.
- [nit] `tools/gen-scaling-benchmark.mjs:311` — `reportProblem` only checks `report.machine` is
  an object: a JSON with `"machine": {}` renders and `--check` passes, writing `- **CPU:**
  undefined (undefined logical cores)`. Require non-empty `cpuModel`/`node`/`platform`/`arch`
  and `cpus >= 1`.
- [nit] `tools/gen-scaling-benchmark.mjs:305-325` — `reportProblem` never cross-checks
  `speedup` against `bestMs`: a hand-edited `speedup: 3.5` renders and `--check` exits 0.
  Pinned by `tests/benchmark/matmul-scaling.test.ts:107-111`, hence nit. Assert
  `row.speedup === Math.round((threads[0].bestMs / row.bestMs) * 100) / 100`.
- [nit] `tools/gen-scaling-benchmark.mjs:136`, `:182` — `bestMs` is rounded to 2 dp inside
  `measure` before the speed-up is taken, and the `baseline === 0 ? 0 : …` branch writes
  `speedup: 0`, which `reportProblem:320` (`speedup <= 0`) rejects. Keep full precision in the
  JSON, round in `renderPage`, treat a non-positive time as a failed run.
- [nit] `tools/gen-scaling-benchmark.mjs:355`, `:362` — `mkdirSync(outDir, { recursive: true })`
  is unguarded: `--out <an existing file>` dies with a raw `EEXIST` stack trace after the whole
  benchmark has run. Check the path is a directory before timing.
- [nit] `tools/gen-scaling-benchmark.mjs:174` — `matchesReference: true` is a literal, not the
  measured value; `measure` exits 1 on a mismatch first, but the record claims what it did not
  read.
- [nit] `tools/gen-scaling-benchmark.mjs:265` — the rendered page hard-codes
  `docs/benchmark/matmul-scaling.json`, so a page written with `--out <other dir>` names a
  file it did not come from.
- [nit] `docs/benchmark/matmul-scaling.md:13-15`, `:21` — the recorded host has 1 logical core
  and the table shows 4 threads at 0.89 speed-up, but nothing says the rows above the core
  count oversubscribe the host. Add that sentence when `machine.cpus < max(thread counts)`.
- [nit] `docs/benchmark/matmul-scaling.md:17` — the reference time (3.20 ms) is printed beside
  the table with no note that it is a separate timing, not the baseline (the 1-thread row is).
- [nit] `tests/benchmark/matmul-scaling.test.ts:182-206` — the test pins `--check`'s exit codes
  but never asserts that `--check` leaves the files alone (verified by hand: on a stale page
  `--check --out <dir>` exits 1 and the page is unchanged, no file created).

## Scope check

In brief: `tools/gen-scaling-benchmark.mjs` (the one-line `--out` guard fix at :69, d35f10c9),
`docs/benchmark/matmul-scaling.{md,json}` generated, `docs/benchmark/README.md:16-17` two table
rows, `tests/benchmark/matmul-scaling.test.ts` (3 tests), `tools/verify.sh:113-116` gate
(`node tools/gen-scaling-benchmark.mjs --check`, which never times), `CHANGELOG.md:9` one line.
`git diff main...ai/phase-4-5 -- docs/setu-plan` is empty; no dependency change; no
commented-out code; no TODO; no new E-code. Out of brief and untouched: the row-split kernel
(WP-5.3.1), chunk sizing (WP-5.3.2), the reduction kernel (WP-5.3.3), the pool and `-t` flag
(WP-5.2.x), the token benchmark pages (WP-043, WP-085). `main`'s snapshot of the generator
still carries the pre-fix guard; the fix lands on merge of ai/phase-4-5.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.3.4.md`, round 038 verify at 2349bfa7; its fix-round re-check: `--out`
exit 1, `--out ""` exit 1, `--out --check` exit 1, same `--out needs a directory` message.)

## Lane run and second reviewer pass (high-risk tier)

At head 0d99bbb6: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/benchmark/matmul-scaling.test.js` -> 3 tests / 3 pass / 0 fail; `node
tools/gen-scaling-benchmark.mjs --check` exit 0. An independent reviewer sub-agent (high-risk
tier) re-ran the prior blocker and the adversarial `--out` forms above, confirmed the guard
closed, reproduced every carried nit at the same line numbers, checked determinism (same JSON
renders byte-identical, no timestamp/random key in the committed JSON, `--check` writes
nothing, working tree clean after every run) and returned **SHIP**, 0 blockers, 12 nits. The
lane independently re-ran the `--render --out` repro (exit 1, nothing written), `--check`
(exit 0) and the test (3/3). Verdict folded in: SHIP.
