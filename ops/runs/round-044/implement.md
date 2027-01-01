# implement — round 044

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.5.1 (Fixed
reduction order) and WP-5.5.2 (Seed plumbing), both risk medium (branch 5.5, per the ledger
note) — not the high-risk tier (4.4, 4.5, 5.1, 5.2, 5.3) — so two packages fit this run. WP-5.5.2
was landed first (its sampling step is what WP-5.5.1's token-id test draws from), then WP-5.5.1.
Both commits are on `ai/phase-4-5`, rebased onto `origin/ai/phase-4-5` (`261a40af`) before the
push; the ledger conflict was resolved to the remote copy and the two `in-progress` statuses
re-applied with `tools/ledger.py`.

## WP-5.5.2 — Seed plumbing

- status: `briefed` -> `in-progress` -> `implemented` (cycle 44)
- commit: `3036bdf0` on `ai/phase-4-5` — `feat(stdlib-rand): the one seed — seeded PRNG and the
  sampling step` + `WP: WP-5.5.2`
- files:
  - `src/stdlib/rand/seed.ts` (new) — `seedOf(value)` normalises a seed to a uint32 (fraction
    truncated, out-of-range wraps, non-finite is 0: std.rand's error type is none, STD-040);
    `Rand.fromSeed(seed)` is a seeded xoshiro128** generator (four uint32 state words from
    splitmix32, 32-bit integer arithmetic only — no clock, no `Math.random`) with the rand.md
    Key API `int(bound)` (rejection sampling, [0, bound)), `float()` ([0, 1)), `choice(items)`
    (undefined for an empty list) and `shuffle(items)` (Fisher-Yates over a copy);
    `workerSeed(seed, worker)` / `workerRand(seed, worker)` derive each worker's stream from
    the one seed and the worker index only (never the worker count, so worker 0 draws the same
    stream at 1 and at 4 workers); `sampleToken(logits, rand, options?)` is the sampling step —
    softmax at `temperature` (default 1) and one `float()` draw against the cumulative weights,
    `temperature: 0` greedy (largest logit, lowest index on a tie), -1 for empty logits.
  - `tests/stdlib/rand/seed.test.ts` (new, 4 tests) — the acceptance test.
  - `CHANGELOG.md` — one line.
- test: `tests/stdlib/rand/seed.test.ts` — "seed plumbing: same seed gives the same tokens"
  (+ "a different seed gives a different stream", "int, float, choice, shuffle — the rand.md
  Key API", "the seed is normalised and the edges hold").
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the module existed —
  `tests/stdlib/rand/seed.test.ts(32,67): error TS2307: Cannot find module
  '../../../src/stdlib/rand/seed.js'`. After: 4/4 pass.
- answers to the brief's open questions (no plan page names an algorithm): PRNG is
  xoshiro128** seeded by splitmix32; the seed is the argument of `Rand.fromSeed` (the state of
  the random effect handler, LANG-093 "seeded PRNG injected through the effect handler"); one
  seed covers `shuffle`/`choice` and every worker's stream (`workerSeed`); sampling is a
  `std.rand` function (`sampleToken`) taking the logits vector, since `llm.md`'s Key API has no
  sample; a fractional or out-of-range seed is normalised, not an error (error type none).
- note: the brief names `src/stdlib/rand/seed.ts`; that is the path used. No `Result` is
  returned — STD-040 gives std.rand the error type `none`.

## WP-5.5.1 — Fixed reduction order

- status: `briefed` -> `in-progress` -> `implemented` (cycle 44)
- commit: `261573c1` on `ai/phase-4-5` — `feat(numeric): fixed reduction order regardless of
  workers` + `WP: WP-5.5.1`
- files:
  - `src/stdlib/num/reduce.ts` (edit) — the fixed order: `REDUCTION_BLOCK = 64`, `fixedBlocks
    (length)` (block boundaries from the length only), `dotBlock(block)` (one block, summed in
    increasing index order), `combineFixed(partials)` (a pairwise binary tree in index order, an
    odd last partial carried up), `dotFixed(a, b)` / `dotFixedArray(a, b)` (the single-threaded
    fixed-order reference). `dotParallel(a, b, pool)` now cuts the elements into the fixed
    blocks, hands runs of blocks to the pool (`dotBlockRun` returns the block sums — still no
    shared accumulator, E6021), joins in submission order and combines the partials with
    `combineFixed`; the blocks and the tree depend only on the length, never on `pool.size` or
    on which worker finishes first, so the result is bit-identical at 1, 2 and 4 workers and
    equals `dotFixed`. `dot(a, b)` and `dotBand` are unchanged as the single-threaded reference;
    the module doc gains the "Fixed order (WP-5.5.1)" section.
  - `tests/stdlib/num/reduction-order.test.ts` (new, 4 tests) — the acceptance test.
  - `CHANGELOG.md` — one line.
- test: `tests/stdlib/num/reduction-order.test.ts` — "fixed reduction order: token ids match at
  1 and 4 threads" (+ "a 1000-term float sum is identical at every worker count", "a
  known-order reference fixes what the fixed order is", "the API — dotFixed, combineFixed,
  fixedBlocks").
- failing-first evidence: on the code before the change, the same 1000-element fixture
  (`floats(1000, 0.37)` / `floats(1000, 0.13)`) gave `dotParallel` `-998463.1354904952` at 1
  worker and `-998463.135490495` at 4 workers, and the 8 vocabulary logits of the acceptance
  test were not bit-identical at 1 vs 4 threads (probe printed `logits equal 1 vs 4: false`).
  After: 4/4 pass; `tests/stdlib/num/reduce.test.ts` (WP-5.3.3) still passes — the fixed order
  is within 1e-5 of `dot` and the ints stay exact.
- answers to the brief's open questions: "fixed order" is the fixed-shape block + pairwise tree
  reduction (not a sequential fold — a fold would still depend on where the blocks end);
  bit-identical across thread counts, not a tolerance; "token ids" are the argmax-free ids the
  seeded sampling step (`sampleToken`, WP-5.5.2) draws from the logits of a small matrix-vector
  product, so the test has a model to draw from without adding a model runner; the package did
  not need to wait for WP-5.3.3 (implemented) or WP-5.2.1 (implemented).
- note: the docs page for the guarantee is WP-5.5.4 ("Document the guarantee", briefed); the
  brief's file list for this package is reduce.ts, the test and CHANGELOG only, so no
  `docs/guides` page is added here. No `docs/setu-plan/**` file was edited.

## Gate

`bash tools/verify.sh` — VERIFY PASSED, exit 0, on `ai/phase-4-5` (node --test 2609 tests, 2599
pass, 0 fail, 10 skipped). Run twice: on the rebased feature commits (determinism rebuild
`d50104d052e5137f3d7b1212712666e28ed80bf8a691eaadfe859d98c366bda8`) and on the ledger commit
`e1621393` (determinism rebuild `b9fd0ebd8d8344e05bde03363e458513e902121e3e71ed5fb3560932d0259780`;
the two differ because the base moved on to the other lanes' commits in between).
