# WP-5.5.1 verify

- **Package:** WP-5.5.1 — Fixed reduction order (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ ac516b12 (gate run here)
- **Implementing commit:** 261573c1 (`feat(numeric): fixed reduction order regardless of workers`);
  pre-change base 3036bdf0 (261573c1^)
- **Verified:** 2027-01-02, round 046, verify lane
- **Acceptance test:** `tests/stdlib/num/reduction-order.test.ts` — "fixed reduction order: token
  ids match at 1 and 4 threads" (4 tests in the file)

```
WP-5.5.1 verify
  gate: bash tools/verify.sh -> exit 0 (22 ok checks, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/stdlib/num/reduction-order.test.js at 3036bdf0 (261573c1^,
          worktree, head test copied in) -> fail (as expected): npm run build exit 2,
          TS2305 Module '"../../../src/stdlib/num/reduce.js"' has no exported member
          'combineFixed' / 'dotBlock' / 'dotFixed' / 'fixedBlocks' / 'REDUCTION_BLOCK'
          (+ TS7006); the emitted .js then fails at import: exit 1, `# tests 1 / # pass 0 /
          # fail 1`, SyntaxError: The requested module '../../../src/stdlib/num/reduce.js' does
          not provide an export named 'REDUCTION_BLOCK'
  after:  node --test dist/tests/stdlib/num/reduction-order.test.js at ac516b12 -> exit 0,
          `# tests 4 / # pass 4 / # fail 0 / # skipped 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI command
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ ac516b12

One sandbox call, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and no `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync; docs/setu-plan consistent; docs outside the
plan consistent (WP-145); docs site links (WP-106); public site; HEAD authored as the owner
(vivekchaudhary.b@gmail.com); ledger valid (150 work packages, 0 missing, 0 invalid status);
tsc --noEmit; tsc build; node --test (2609 tests, 2599 pass, 0 fail, 10 skipped); fleet owner
check (WP-136); fleet metrics (WP-139); diagnostic style + the three catalogue sync checks;
real-program token benchmark (A-10); matmul scaling page in sync (WP-5.3.4); determinism —
byte-identical rebuild `b9fd0ebd8d8344e05bde03363e458513e902121e3e71ed5fb3560932d0259780`.
The gate's "install dependencies (only if missing)" step produced no `ok:` line because
`node_modules` was already installed in this clone before the gate ran — 22 of 22 executed
checks ok.

## Before / after evidence

- **Before:** worktree at 3036bdf0 (261573c1^) with the head's
  `tests/stdlib/num/reduction-order.test.ts` copied in. `src/stdlib/num/reduce.ts` exists there
  (WP-5.3.3) but exports none of the fixed-order pieces. `npm run build` -> exit 2, TS2305 for
  `combineFixed`, `dotBlock`, `dotFixed`, `fixedBlocks`, `REDUCTION_BLOCK` (plus TS7006 on the
  untyped callbacks). `node --test dist/tests/stdlib/num/reduction-order.test.js` -> exit 1,
  `# tests 1 / # pass 0 / # fail 1`, `SyntaxError: The requested module
  '../../../src/stdlib/num/reduce.js' does not provide an export named 'REDUCTION_BLOCK'`.
- **After:** at ac516b12, `node --test dist/tests/stdlib/num/reduction-order.test.js` -> exit 0,
  `# tests 4 / # pass 4 / # fail 0 / # skipped 0`. Tests: (1) "token ids match at 1 and 4
  threads" — 1000-element vectors, 8 vocab rows, `dotParallel` through a real `Pool` at 1, 2 and
  4 workers: the logits are `Object.is`-identical and `sampleToken(logits, Rand.fromSeed(42))`
  gives the same token id; (2) "a 1000-term float sum is identical at every worker count" —
  equals an independently written fixed-order reference, and the fixture is shown to differ from
  a left fold; (3) "a known-order reference fixes what the fixed order is" — 4-element pairwise
  tree = 30, and the 256-term 1e16/1/-1e16/1 case gives 0 (the tree) at 1, 2 and 4 workers while
  a left fold gives 1; (4) the exported API (`dotFixed`, `combineFixed`, `fixedBlocks`,
  `REDUCTION_BLOCK`) and the edges.

## What the code does (read, not inferred)

`src/stdlib/num/reduce.ts` at ac516b12: `REDUCTION_BLOCK = 64`; `fixedBlocks(length)` cuts the
length into fixed blocks; `dotBlock` sums a block in increasing index order; `combineFixed`
combines partial sums by a pairwise binary tree in index order; `dotFixed` / `dotFixedArray` are
the single-threaded fixed-order reference; `dotParallel(a, b, pool)` submits one `dotBlockRun`
per run of blocks, joins the jobs **in submission order** so partials land in block order
whatever order the workers finish, then returns `combineFixed(partials)` — the worker count
changes only how many blocks each run covers, never the sum.

## Scope check

- Files in 261573c1: `src/stdlib/num/reduce.ts`, `tests/stdlib/num/reduction-order.test.ts` (new),
  `CHANGELOG.md` (one line). `docs/setu-plan/**` untouched. No other source file changed.
- Out of scope, untouched: seed plumbing (WP-5.5.2, implemented — another package), the repro
  test (WP-5.5.3), the guarantee page (WP-5.5.4), the parallel reduction kernel parity (WP-5.3.3),
  the benchmark page (WP-5.3.4), atomics (WP-5.4.x).

## Verdict

**verified** — gate green (VERIFY PASSED, 22 of 22 executed checks ok, 2609 tests / 2599 pass /
0 fail), fails-before / passes-after proven on `tests/stdlib/num/reduction-order.test.ts`, and
`dotParallel` at 1, 2 and 4 workers is bit-identical to the fixed-order reference `dotFixed`.
