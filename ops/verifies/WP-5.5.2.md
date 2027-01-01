# WP-5.5.2 verify

- **Package:** WP-5.5.2 — Seed plumbing (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 48244fac (gate run here)
- **Implementing commit:** 3036bdf0 (`feat(stdlib-rand): the one seed — seeded PRNG and the sampling step`);
  pre-change base 261a40af (3036bdf0^)
- **Verified:** 2027-01-02, round 046, verify lane
- **Acceptance test:** `tests/stdlib/rand/seed.test.ts` — "seed plumbing: same seed gives the same
  tokens" (4 tests in the file)

```
WP-5.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (22 ok checks, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/stdlib/rand/seed.test.js at 261a40af (3036bdf0^, worktree,
          head test copied in) -> fail (as expected): npm run build exit 2, TS2307 Cannot find
          module '../../../src/stdlib/rand/seed.js'; node --test exit 1, `# tests 1 / # pass 0 /
          # fail 1`, ERR_MODULE_NOT_FOUND: Cannot find module
          '/scratch/work/before-552/dist/src/stdlib/rand/seed.js'
  after:  node --test dist/tests/stdlib/rand/seed.test.js at 48244fac -> exit 0,
          `# tests 4 / # pass 4 / # fail 0 / # skipped 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI command
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 48244fac

One sandbox call, exit 0, result line `VERIFY PASSED`, 22 `ok:` lines and 0 `GATE FAILED`.
Checks: node >= 20; registry in sync with the plan docs; docs/setu-plan consistent; docs outside
the plan consistent (WP-145); docs site links (WP-106); public site; HEAD authored as the owner
(vivekchaudhary.b@gmail.com); ledger valid (150 work packages, 0 missing, 0 invalid status);
tsc --noEmit; tsc build; node --test (2609 tests, 2599 pass, 0 fail, 10 skipped); fleet owner
check (WP-136); fleet metrics (WP-139); diagnostic style + the three catalogue sync checks;
real-program token benchmark (A-10); matmul scaling page in sync (WP-5.3.4); determinism —
byte-identical rebuild `b9fd0ebd8d8344e05bde03363e458513e902121e3e71ed5fb3560932d0259780`.
The gate was run twice in this clone (both exit 0, same 22 ok lines and the same hash).

## Before / after evidence

- **Before:** worktree at 261a40af (3036bdf0^) with the head's `tests/stdlib/rand/seed.test.ts`
  copied in. `src/stdlib/rand/` does not exist there. `npm run build` -> exit 2, TS2307
  `Cannot find module '../../../src/stdlib/rand/seed.js'`. The emitted
  `dist/tests/stdlib/rand/seed.test.js` still fails at import: `node --test` -> exit 1,
  `# tests 1 / # pass 0 / # fail 1`, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  '.../dist/src/stdlib/rand/seed.js'`.
- **After:** at 48244fac, `node --test dist/tests/stdlib/rand/seed.test.js` -> exit 0,
  `# tests 4 / # pass 4 / # fail 0 / # skipped 0`. Tests: (1) "same seed gives the same tokens"
  — two fresh generators on seed 42 give the same 64-int and 64-float sequences, the same 32
  sampled token ids from a fixed logits vector (all in range), the whole sampling path run twice
  gives identical tokens, worker 0's stream is identical at 1 and at 4 workers, the four worker
  streams differ, `workerSeed(42, w)` is a function of seed and index only; (2) "a different
  seed gives a different stream" — seed 42 vs 43 differ in ints, floats, sampled tokens and
  worker seed; (3) the rand.md Key API — `int(bound)` reaches all of 0..4, `float()` in [0, 1),
  `choice` (undefined on an empty list), `shuffle` is a permutation, non-mutating, seed-stable;
  (4) edges — `seedOf` truncates/wraps, greedy temperature 0 picks the max logit (lowest index on
  a tie), empty logits -> -1.

## What the code does (read, not inferred)

`src/stdlib/rand/seed.ts` at 48244fac: `seedOf(value)` normalises a seed to a uint32 (fraction
truncates, out-of-range wraps, non-finite is 0 — std.rand's error type is none, STD-040);
`Rand` is xoshiro128** over four uint32 words seeded from the one seed by splitmix32, 32-bit
integer arithmetic only (`Math.imul`, `>>>`, `<<`, `|`); `Rand.fromSeed(seed)`; the rand.md Key
API `int(bound)` (rejection sampling), `float()`, `choice(items)`, `shuffle(items)` (Fisher-Yates
over a copy); `workerSeed(seed, worker)` / `workerRand(seed, worker)` derive a worker's stream
from the one seed and the worker index only; `sampleToken(logits, rand, options?)` is the
sampling step — softmax at `temperature` (default 1) plus one `float()` draw, temperature 0 is
greedy, empty logits -> -1. A grep of `src/stdlib/rand/seed.ts` for `Math.random`, `Date.now`,
`new Date`, `performance.now` finds only the doc comment saying there is none.

## Note (not a blocker)

The brief's "same seed at 1 and at 4 workers" is expressed in the test through
`workerRand(seed, index)`, which is the same call for worker 0 in both cases — the test proves
the stream is a function of seed + index (never of the worker count, a clock or `Math.random`),
which is the property the brief asks for; there is no thread pool in this package's scope
(WP-5.2.x).

## Scope check

- Files in 3036bdf0: `src/stdlib/rand/seed.ts` (new), `tests/stdlib/rand/seed.test.ts` (new),
  `CHANGELOG.md` (one line), `ops/ledger.json` (status). `docs/setu-plan/**` untouched.
- Out of scope, untouched: fixed reduction order (WP-5.5.1, verified), the repro test (WP-5.5.3),
  the guarantee page (WP-5.5.4), the matmul/reduction kernels (WP-5.3.x), the pool and -t flag
  (WP-5.2.x), atomics (WP-5.4.x), the random effect checker (LANG-093).

## Verdict

**verified** — gate green (VERIFY PASSED, 22 of 22 executed checks ok, 2609 tests / 2599 pass /
0 fail), fails-before / passes-after proven on `tests/stdlib/rand/seed.test.ts`, and the source
has no clock or `Math.random`: the one seed is the only source of sampling.
