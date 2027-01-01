# WP-5.5.3 review

- **Package:** WP-5.5.3 — Repro test (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ 8e102e87. The verify record (`ops/verifies/WP-5.5.3.md`) cites
  implementing commit 3191d074 over base 86be4c01; both hashes are gone after the round-049
  history rewrite — the files are carried by c1efea68 (`feat(stdlib-sync): Backend emit`, message
  `WP: WP-5.4.3`), which bundles WP-5.4.1–5.4.4 and WP-5.5.1–5.5.4 in one commit. `git diff
  main...ai/phase-4-5` is only `ops/runs/round-049/integrate.md` (main is at 943df233, an ancestor
  of head), so the package diff was read with `git show c1efea68 -- <paths>` and the files at head.
  Package files: `tests/stdlib/num/repro.test.ts` (new, 110 lines), `CHANGELOG.md:8` (one line).
  No prior review.
- **Reviewed:** 2027-01-02, round 049, review lane — reviewer sub-agent pass + lane re-check at
  head. Medium risk — one reviewer pass (not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
  packages).

## Verdict

**SHIP** — 0 blockers, 4 nits.

## Findings (nits only)

- [nit] `tests/stdlib/num/repro.test.ts:28-30` — the header says the golden pin makes "a change
  to the reduction order, the PRNG or the sampling step" fail. It does not catch a reduction
  order change: a probe replacing `dotParallel` with a left fold and with a reverse left fold
  gives logits differing bitwise in 7 of the 8 rows yet still draws `[1, 6, 0, 1]`, so the golden
  at :87 passes unchanged. The thread-count guarantee is held by :94-99 instead; say "a change
  to the PRNG or the sampling step".
- [nit] `tests/stdlib/num/repro.test.ts:57` — the fixture is built from `Math.sin` / `Math.cos`,
  whose last-bit result is implementation-defined across JS engines and platforms; the golden
  `[1, 6, 0, 1]` at :87 could drift on a different engine. The WP-5.5.1 test uses the same
  fixture, so this is consistent, but a literal table would be engine-independent.
- [nit] `tests/stdlib/num/repro.test.ts:75` — `LOGIT_SCALE` (:46) is applied to every logit and
  is not explained beyond "the fixed output scale of the model"; the fixture model's shape (one
  `dotParallel` per vocabulary row, then `sampleToken`) is described in the header but the
  scale's role is not. One sentence would do.
- [nit] `tests/stdlib/num/repro.test.ts:72` — the test runs over `Pool` (WP-5.2.1, `blocked` at
  `src/stdlib/sync/pool.ts:203`: the worker's `fail()` reads the module-level `current` job).
  `dotBlockRun` is pure and never throws, so the bug cannot be reached from this test (recorded
  as in the WP-5.5.1 review), but the dependency is visible here.

## What the test does (read at head, not inferred)

`tests/stdlib/num/repro.test.ts` — two tests, both named as the brief's acceptance test:

1. `repro: the same input produces the same token ids twice` (:89-104) — a fixed input vector
   (N = 256, `floats` sine/cosine fixture), 8 fixed weight rows, seed 42: `runModel` (:71-84)
   takes `Pool.new(workers)`, one `dotParallel(row, input, pool)` per row for the logits (scaled
   by 0.05), then `STEPS = 4` ids drawn with `sampleToken` over `Rand.fromSeed(seed)`. Two runs at
   1 worker are equal (:94), two runs at 4 workers are equal (:98), the 1-worker and 4-worker
   lists are equal (:99, the WP-5.5.1 guarantee); a run at `SEED + 1` differs (:102-103), so the
   test can fail; every id is asserted in `[0, VOCAB)` (:93). The pool is shut down in a
   `finally` (:82).
2. `repro: the golden token-id list is kept as the regression case` (:106-110) — the list is
   pinned to `GOLDEN = [1, 6, 0, 1]` (:87) at 1 worker and at 4 workers (T-049's "a failing case
   is kept as a regression case").

No source file changes, no new diagnostic, no `Math.random` / `Date` (the fixture is the fixed
sine/cosine mix, the only randomness is the seeded `Rand`).

## Scope check

In brief: the deliverable is exactly brief §3 — `tests/stdlib/num/repro.test.ts` (new) and
`CHANGELOG.md:8` (one line). `docs/setu-plan/**` untouched by the file set; no `src/` change, no
new dependency, no TODO, no commented-out code. Out of scope and untouched: fixed reduction order
(WP-5.5.1, merged), seed plumbing (WP-5.5.2, reviewed), the guarantee page (WP-5.5.4), the model,
kernels and pool (WP-5.3.x, WP-5.2.x), the 10M fixture (WP-4.5.4).

The "fails before" reading: the commit is test-only and the code it exercises (WP-5.5.1
`dotParallel`, WP-5.5.2 `Rand` / `sampleToken`) predates it, so at the base commit the test file
does not exist (red = no test) and copying the head test into the base worktree passes 2/2 — the
brief's "fails before (no path to run)" holds in that form, as the verify record states. Not a
blocker for a test-only package.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.5.3.md`, round 049 verify; gate exit 0, 23 of 23 executed checks ok, 2612
tests / 2602 pass / 0 fail / 10 skipped, determinism byte-identical rebuild
`2cb74952…ec28`.)

## Lane run

At head 8e102e87: `npm install`; `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/num/repro.test.js` -> `# tests 2 / # pass 2 / # fail 0 / # skipped 0`, run 5
times, 2/2 every time. The reviewer sub-agent read the diff, brief and both files and returned
**SHIP**, 0 blockers, 3 nits; the lane re-check added the golden-pin probe above (a left-fold and
a reverse left-fold reduction both still draw `[1, 6, 0, 1]`, which is why the :28-30 comment is
a nit) and confirmed the golden value by an independent run.

## Note (not a finding on this diff)

The round-049 history rewrite dropped the verify hashes (3191d074, 55ba25f0, 8937ec80, 86be4c01)
from the repository, and c1efea68 carries eight work packages under a `WP: WP-5.4.3` message.
The package content is intact at head; recorded so the stale hashes in the ledger note and the
verify record are explained.
