# WP-5.3.4 review

- **Package:** WP-5.3.4 — Benchmark page (numeric, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ cd89e98c — `tools/gen-scaling-benchmark.mjs` (new, 366 lines),
  `docs/benchmark/matmul-scaling.md` + `docs/benchmark/matmul-scaling.json` (new, generated),
  `docs/benchmark/README.md` two table rows, `tests/benchmark/matmul-scaling.test.ts` (new,
  3 tests), `tools/verify.sh:113-116` (the `--check` gate), `CHANGELOG.md` one line.
  No prior review.
- **Reviewed:** 2027-01-01, round 037, review lane — with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md` `5.3 parallel matmul = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; this review
  is of the WP-5.3.4 files at head cd89e98c.

## Verdict

**BLOCK** — 1 blocker: the `--out` guard fails open when `--out` is the last argument, so the
generator silently writes the page and the JSON into the current directory instead of erroring.

## Findings

- [blocker] `tools/gen-scaling-benchmark.mjs:68-72` — the guard that is there to reject
  `--out` with no directory does not fire for the missing-value case. Line 68 resolves
  `args[outFlag + 1] ?? ""`, and `resolve("")` is `process.cwd()`; line 69 only rejects a next
  token that `startsWith("--")`, which `""` does not. Reproduced at head: with the recorded JSON
  in a scratch directory, `node tools/gen-scaling-benchmark.mjs --render --out` wrote
  `matmul-scaling.md` into that directory and exited 0; in the default mode the same invocation
  runs the whole benchmark and writes `matmul-scaling.{md,json}` into the cwd, leaves
  `docs/benchmark/` stale, and still exits 0 with a `wrote …` line — the user believes the page
  was regenerated and `--check` in `tools/verify.sh` keeps passing on the old pair. The tool's
  own message (`--out needs a directory: …`, line 70) shows the intended contract. Fix:
  `if (outFlag !== -1 && (outFlag + 1 >= args.length || args[outFlag + 1].trim() === "" ||
  args[outFlag + 1].startsWith("--"))) { … process.exit(1); }`.

Nits (do not block):

- [nit] `tools/gen-scaling-benchmark.mjs:64-67` — unknown flags are ignored and fall through to
  the default action, which rewrites the committed pair: `--help` or a typo (`--chekc`) re-runs
  the benchmark and overwrites `docs/benchmark/matmul-scaling.{json,md}` with fresh timings.
  Copies `tools/gen-real-program-benchmark.mjs:101`, where the default output is deterministic;
  here it is not. Accept only the three known flags plus the `--out` value, else exit 1.
- [nit] `tools/gen-scaling-benchmark.mjs:311` — `reportProblem` checks only that
  `report.machine` is an object: a recorded JSON with `"machine": {}` passes and `--render`
  writes a page reading `- **CPU:** undefined (undefined logical cores)`. Require `cpuModel`,
  `node`, `platform`, `arch` to be non-empty strings and `cpus >= 1`.
- [nit] `tools/gen-scaling-benchmark.mjs:305-325` — `reportProblem` never cross-checks `speedup`
  against `bestMs`, so a hand-edited `speedup: 3.5` renders and passes `--check`. The committed
  pair is still pinned by `tests/benchmark/matmul-scaling.test.ts:107-111`, hence nit. Assert
  `row.speedup === Math.round((threads[0].bestMs / row.bestMs) * 100) / 100`.
- [nit] `tools/gen-scaling-benchmark.mjs:136`, `:181-182` — `bestMs` is rounded to 2 dp inside
  `measure` and the speed-up is then the ratio of two rounded numbers; and the
  `baseline === 0 ? 0 : …` branch writes `speedup: 0`, which `reportProblem:320`
  (`speedup <= 0`) rejects — a run whose 1-thread time rounds to 0.00 writes a JSON its own
  `--check` refuses. Keep full precision in the JSON, round in `renderPage`, treat a
  non-positive time as a failed run.
- [nit] `tools/gen-scaling-benchmark.mjs:355`, `:362` — `mkdirSync(outDir, { recursive: true })`
  is unguarded: `--out` at an existing file dies with a raw `EEXIST` stack trace.
- [nit] `tools/gen-scaling-benchmark.mjs:174` — `matchesReference: true` is a literal, not the
  measured value; `measure` exits 1 on a mismatch first, so it is true today, but the record
  claims what it did not read.
- [nit] `tools/gen-scaling-benchmark.mjs:265` (rendered at `docs/benchmark/matmul-scaling.md:50`)
  — the page text hard-codes `docs/benchmark/matmul-scaling.json`, so a page written with
  `--out <other dir>` names a file it did not come from.
- [nit] `docs/benchmark/matmul-scaling.md:13-15`, `:21` — the recorded host has 1 logical core
  and the table shows 4 threads at 0.89 speed-up, but nothing says the rows above the core count
  oversubscribe the host, so the table reads as a scaling regression. Add that sentence when
  `machine.cpus < max(thread counts)`.
- [nit] `docs/benchmark/matmul-scaling.md:17` — the reference time (3.20 ms) is printed beside
  the table with no note that it is a separate timing, not the baseline (the 1-thread row is).
- [nit] `tests/benchmark/matmul-scaling.test.ts:182-206` — the test pins the exit codes of
  `--check` but never asserts that `--check` leaves the files alone; that invariant lives only
  in the code.

## Scope check

In brief: `tools/gen-scaling-benchmark.mjs` new — a real run of `matmulRowSplit` over
`Pool.new(threads)` at 1, 2 and 4 threads on one deterministic N = 128 input (LCG, no
`Math.random`), one warm-up then the best of 3 wall-clock runs, each product compared bit for
bit with the single-threaded `matmul`, writing `docs/benchmark/matmul-scaling.{md,json}`, with
`--render` (page from the recorded JSON, no timing) and `--check` (renders in memory, exits 1 on
a stale or missing page, never writes) wired into `tools/verify.sh:113-116` beside the existing
benchmark gate; `docs/benchmark/README.md` two rows; `tests/benchmark/matmul-scaling.test.ts`
new (the acceptance test "scaling page: regenerates from results" plus the committed-table and
`--check` cases); `CHANGELOG.md` one line. No `docs/setu-plan/**` edit (empty diff against
`origin/main`), no new dependency, no commented-out code, no TODO, no new E-code. Out of brief
and untouched: the row-split kernel (WP-5.3.1), chunk sizing (WP-5.3.2), the reduction kernel
(WP-5.3.3), the pool and `-t` flag (WP-5.2.x), the token benchmark pages (WP-043, WP-085).

## Verifier block (quoted)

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

(`ops/verifies/WP-5.3.4.md`, verified 2027-01-01 round 035.)

## Lane run

At head cd89e98c: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/benchmark/matmul-scaling.test.js` -> 3 tests / 3 pass / 0 fail; `node
tools/gen-scaling-benchmark.mjs --check` -> exit 0 (`ok: the matmul scaling page is current
(N=128: 1t 3.63ms x1.00, 2t 3.49ms x1.04, 4t 4.09ms x0.89)`). The blocker was reproduced with
`--render --out` in a scratch directory holding the recorded JSON: `wrote
/tmp/outbug2/matmul-scaling.md …`, exit 0.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the verify block and the files at
`ai/phase-4-5`, rebuilt and ran 3/3, `--check` exit 0, rendered the page twice from the recorded
JSON (byte-identical, no timestamp or randomness), ran `--check` against a truncated JSON, rows
in the wrong order (2,1,4), duplicate rows, a missing page and a trailing-newline edit (exit 1,
nothing written), fault-injected an err Result and a 1e-9-perturbed product into the built
kernel (exit 1, no output), and confirmed `tools/verify.sh:113-115` calls only `--check`, which
never times, so the gate is deterministic. It returned **BLOCK** on the same `--out` guard at
`tools/gen-scaling-benchmark.mjs:68-72` plus the nits above; this reviewer reproduced the
blocker independently. Verdict folded in: BLOCK.
