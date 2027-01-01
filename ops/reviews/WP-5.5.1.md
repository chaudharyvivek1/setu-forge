# WP-5.5.1 review

- **Package:** WP-5.5.1 — Fixed reduction order (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 48244fac — implementing commit 261573c1
  (`feat(numeric): fixed reduction order regardless of workers`), base 3036bdf0:
  `src/stdlib/num/reduce.ts` (+193 / -26), `tests/stdlib/num/reduction-order.test.ts` (new, 213
  lines), `CHANGELOG.md:7` one line. No prior review.
- **Reviewed:** 2027-01-02, round 046, review lane — reviewer sub-agent pass + lane re-check at
  head. Medium risk — one reviewer pass (not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
  packages).

## Verdict

**SHIP** — 0 blockers, 2 nits.

## Findings (nits only)

- [nit] `src/stdlib/num/reduce.ts:255` — the `DotBlock` doc says "the work one pool task does in
  the fixed-order reduction", but a pool task now runs a *run* of blocks (`DotBlockRun`,
  :338-344) and `DotBlock` is only the single-block shape `dotBlock` takes. Say "one block of a
  dot product" and point at `DotBlockRun`.
- [nit] `tests/stdlib/num/reduction-order.test.ts:140` — the comment says "[1, 2, 3, 4]: the
  pairwise tree is (1+2) + (3+4) = 10" while the assertion that follows (:142) is the dot
  product 30. Reword to "1*1 + 2*2 + 3*3 + 4*4 = 30" (the tree example is at :143 and :182).

## What the code does (read at head, not inferred)

`src/stdlib/num/reduce.ts`:

- `REDUCTION_BLOCK = 64` (:253) and `fixedBlocks(length)` (:274-280) depend on `length` only.
- `dotBlock` (:286-291) sums a block in increasing index order; `combineFixed` (:299-310) is a
  pairwise binary tree over the partials in index order (an odd last partial carried up);
  `dotFixedArray` (:316-322) / `dotFixed` (:329-333) are the single-threaded fixed-order
  reference.
- `dotBlockRun` (:347-358) returns the block sums of blocks `[blockStart, blockEnd)`; the block
  size travels in the argument (`DotBlockRun.blockSize`), because `pool.submit` sends the task
  as its own source and it reaches nothing from the module scope.
- `dotParallel` (:377-426): `blocks = Math.ceil(length / REDUCTION_BLOCK)` (:387); `pool.size`
  only decides how many blocks each task covers (:390-391), never the block boundaries. The
  submit loop (:394-409) steps `blockStart` by `blocksPerWorker >= 1` with
  `blockEnd = Math.min(blocks, blockStart + blocksPerWorker)` — every block index
  `0..blocks-1` covered exactly once, in block order. Jobs are joined in submission order
  (:415-422) and each job's block sums are appended in block order, so worker completion order
  cannot reach the result. `combineFixed(partials)` then applies the same tree as `dotFixed`.
  Empty input returns `ok(0)` before any submit (:383).
- No shared accumulator (E6021): each task returns its own block sums.

The acceptance test `tests/stdlib/num/reduction-order.test.ts` — "fixed reduction order: token
ids match at 1 and 4 threads": (1) 1000-element vectors, 8 vocabulary rows, `dotParallel`
through a real `Pool` at 1, 2 and 4 workers — the logits are `Object.is`-identical and
`sampleToken(logits, Rand.fromSeed(42))` gives the same token id; (2) a 1000-term float sum
equals an independently written fixed-order reference and differs from a left fold; (3) a
known-order reference: the 4-element tree is 30 and the 256-term 1e16 / 1 / -1e16 / 1 case is 0
(the tree) at 1, 2 and 4 workers while a left fold is 1; (4) the exported API and the edges
(empty, one element, more workers than blocks). The test's `fixedOrder` reference (:79-95) is
written independently (its own loop, its own literal 64, its own tree).

## Scope check

In brief: 261573c1 touches exactly the three files brief §3 lists —
`src/stdlib/num/reduce.ts`, `tests/stdlib/num/reduction-order.test.ts` (new),
`CHANGELOG.md:7` (one line). `git show --name-only 261573c1` has zero `docs/setu-plan/**`
paths, no other source file, no `package*.json`; no new dependency, no TODO, no commented-out
code, no `Date` / `Math.random` (the test fixtures are a deterministic sine/cosine mix, the
sampler is the seeded `Rand` of WP-5.5.2). No new diagnostic code. Out of scope and untouched:
seed plumbing (WP-5.5.2, implemented in the base commit 3036bdf0 and imported by the test as
`sampleToken` / `Rand`), the repro test (WP-5.5.3), the guarantee page (WP-5.5.4), the parallel
reduction kernel parity (WP-5.3.3), the benchmark page (WP-5.3.4), atomics (WP-5.4.x).
`matVecParallel` keeps its per-row band shape (each row summed in increasing order by one
task), unchanged by this diff.

## Note (not a finding on this diff)

The test and `dotParallel` run over `Pool` (WP-5.2.1), which is `blocked` in the ledger (round
037: `src/stdlib/sync/pool.ts:203` — the worker's `fail()` reads the module-level `current`
job). `dotBlockRun` is pure and never throws, so that bug cannot reach this package's path;
recorded only so the dependency is visible when 5.2.1 is fixed.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.5.1.md`, round 046 verify at ac516b12; gate exit 0, 22 of 22 executed
checks ok, 2609 tests / 2599 pass / 0 fail / 10 skipped, determinism byte-identical rebuild
`b9fd0ebd…9780`.)

## Lane run

At head 48244fac: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/num/reduction-order.test.js` -> `# tests 4 / # pass 4 / # fail 0 / # skipped
0`. The reviewer sub-agent re-ran the test and an independent probe (lengths 0, 1, 63, 64, 65,
129, 1000, 4097 at 1, 2 and 4 workers: `dotParallel` `Object.is`-identical to `dotFixed` and
across worker counts) and returned **SHIP**, 0 blockers, 2 nits (the two above).
