# WP-5.5.3 verify

- **Package:** WP-5.5.3 — Repro test (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 8937ec80 (gate run here)
- **Implementing commit:** 3191d074 (`test(numeric): the repro test — the same input produces the
  same token ids twice`); pre-change base 86be4c01 (3191d074^)
- **Verified:** 2027-01-02, round 049, verify lane
- **Acceptance test:** `tests/stdlib/num/repro.test.ts` — "repro: the same input produces the same
  token ids twice" (2 tests in the file)

```
WP-5.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (23 ok checks, VERIFY PASSED, no GATE FAILED line)
  before: node --test dist/tests/stdlib/num/repro.test.js at 86be4c01 (3191d074^, worktree) ->
          fail (as expected): the acceptance test file does not exist at the base commit,
          `Could not find '/scratch/work/before-553/dist/tests/stdlib/num/repro.test.js'`;
          with the head test copied into the base worktree it passes 2/2 (the commit is
          test-only; the code it exercises, WP-5.5.1 dotParallel and WP-5.5.2 Rand/sampleToken,
          predates it) — so the red is the missing test, not a missing behaviour
  after:  node --test dist/tests/stdlib/num/repro.test.js at 8937ec80 -> exit 0,
          `# tests 2 / # pass 2 / # fail 0 / # skipped 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0); the brief names no CLI command
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 8937ec80

One sandbox call, exit 0, result line `VERIFY PASSED`, 23 `ok:` lines and 0 `GATE FAILED`.
Checks: node >= 20 (v20.20.2); registry in sync with the plan docs (1017 agents, 190 work
packages, 320 diagnostics); docs/setu-plan consistent; docs outside the plan consistent (WP-145);
docs site links (WP-106); public site; HEAD authored as the owner (vivekchaudhary.b@gmail.com);
ledger valid (150 work packages, 0 missing, 0 invalid status); npm install; tsc --noEmit;
tsc build; node --test (2612 tests, 2602 pass, 0 fail, 10 skipped); fleet owner check (WP-136);
fleet metrics (WP-139); diagnostic style + the three catalogue sync checks; real-program token
benchmark (A-10); matmul scaling page in sync (WP-5.3.4); determinism — byte-identical rebuild
`2cb7495212afb4b9963072a6626966a25ae64585d9b39bc0c954073993daec28`.

## Before / after evidence

- **Before:** worktree at 86be4c01 (3191d074^). `npm run build` -> exit 0. The acceptance test
  does not exist there: `node --test dist/tests/stdlib/num/repro.test.js` ->
  `Could not find '/scratch/work/before-553/dist/tests/stdlib/num/repro.test.js'` (red: no test).
  Copying the head `tests/stdlib/num/repro.test.ts` into the base worktree and rebuilding -> exit
  0, `# tests 2 / # pass 2 / # fail 0`: expected, because the commit is a test only and the code
  under test (`dotParallel`, `Pool`, `Rand.fromSeed`, `sampleToken`) landed earlier in WP-5.5.1
  and WP-5.5.2. The brief's "fails before (no path to run)" holds as "the test is absent at base".
- **After:** at 8937ec80, `node --test dist/tests/stdlib/num/repro.test.js` -> exit 0,
  `# tests 2 / # pass 2 / # fail 0 / # skipped 0`. Tests: (1) "repro: the same input produces the
  same token ids twice" — a fixed input vector (N=256), fixed weights and a fixed seed run
  through the model path (one `dotParallel` per vocabulary row, then `sampleToken` over
  `Rand.fromSeed(seed)`) twice: equal at 1 thread, equal at 4 threads, and equal across 1 and 4
  threads; a different seed gives a different token-id list (the test can fail); (2) "repro: the
  golden token-id list is kept as the regression case" — the list pinned to a checked-in golden
  value `[1,6,0,1]` (T-049), so a change to the reduction order, the PRNG or the sampling step
  fails here.

## Scope check

- Files in 3191d074: `tests/stdlib/num/repro.test.ts` (new, 110 lines), `CHANGELOG.md` (one
  line). `docs/setu-plan/**` untouched. No source file changed.
- Out of scope, untouched: fixed reduction order (WP-5.5.1, verified), seed plumbing (WP-5.5.2,
  verified), the guarantee page (WP-5.5.4), the model, kernels and pool (WP-5.3.x, WP-5.2.x).

## Verdict

**verified** — gate green (VERIFY PASSED, 23 of 23 executed checks ok, 2612 tests / 2602 pass /
0 fail), the acceptance test is absent at the base commit and passes at head, and it can fail
(a different seed differs; a golden list is pinned).
