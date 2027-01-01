# WP-5.5.2 review

- **Package:** WP-5.5.2 — Seed plumbing (numeric, phase 5, risk medium)
- **Branch:** `ai/phase-4-5` @ f9822af2 — implementing commit 3036bdf0
  (`feat(stdlib-rand): the one seed — seeded PRNG and the sampling step`), base 261a40af:
  `src/stdlib/rand/seed.ts` (new, 248 lines), `tests/stdlib/rand/seed.test.ts` (new, 148 lines),
  `CHANGELOG.md:10` one line. No prior review.
- **Reviewed:** 2027-01-02, round 046, review lane — reviewer sub-agent pass + lane re-check at
  head. Medium risk — one reviewer pass (not one of the high-risk 4.4 / 4.5 / 5.1 / 5.2 / 5.3
  packages).

## Verdict

**SHIP** — 0 blockers, 6 nits.

## Findings (nits only)

- [nit] `tests/stdlib/rand/seed.test.ts:90-94` — the assertion compares
  `[0,1,2,3].map(w => workerSeed(42,w))` with the same expression again; it cannot fail. The
  property it names ("a worker seed is a function of the one seed and the worker index only") is
  not tested there — pin the four uint32 seeds as literals, or compare against an independently
  written mix. The stream side of the claim is asserted for real at :88-89 and :104.
- [nit] `tests/stdlib/rand/seed.test.ts:95-97` — the comment says "the same tokens as at 1
  worker" but the assertion compares two runs of `sample(workerRand(42, 0), 16)`; it checks
  replay of the sampling path, not a worker count (the API takes no worker count by design).
  Reword the comment to match the assertion.
- [nit] `src/stdlib/rand/seed.ts:67-68` — `UINT32 = 0x1_0000_0000` is 2^32, the modulus of a
  uint32 range, not a mask; the doc line "The mask of a uint32" is wrong. Say "2^32, the size
  of the uint32 range".
- [nit] `src/stdlib/rand/seed.ts:206-210` — the doc says greedy only for `temperature: 0` (or
  less), but :217 also takes the greedy branch for a NaN or infinite temperature
  (`!(temperature > 0) || !Number.isFinite(temperature)`). State it in the doc.
- [nit] `src/stdlib/rand/seed.ts:191` — `seedOf(worker) + 1` wraps mod 2^32, so
  `workerSeed(42, -1) === workerSeed(42, 4294967295)`; a negative or huge worker index is not
  rejected. Document that the index is a uint32 or guard it.
- [nit] `src/stdlib/rand/seed.ts:230-247` — a NaN logit makes `max` ignore that entry and
  `total` NaN, the draw loop never returns early and the function falls through to `return
  n - 1` (e.g. `sampleToken([NaN, 1, 2], Rand.fromSeed(42))` returns 2). Logits come from the
  fixed-order reduction (WP-5.5.1) so this is a caller bug, but say what a NaN logit does.

## What the code does (read at head, not inferred)

`src/stdlib/rand/seed.ts`:

- `Seed = number`, `DEFAULT_SEED = 0` (:63-66); `seedOf(value)` (:77-80) truncates a fraction,
  wraps into the uint32 space with `>>> 0`, and maps a non-finite value to 0 (std.rand's error
  type is none — STD-040).
- `splitmix32` (:87-95) is the standard step (`+0x9e3779b9`, `0x21f0aaad`, `0x735a2d97`, the
  three xor-shifts); `Rand` (:101-180) is xoshiro128** over four uint32 words — `nextUint32`
  (:139-150) matches the published step (`rotl(s1 * 5, 7) * 9`, `t = s1 << 9`, the s2/s3/s1/s0
  xor order, `s3 = rotl(s3, 11)`), all with `Math.imul` / `>>>` / `<<` / `|`; the state is
  seeded by four splitmix32 words from the one seed (:113-126) with a non-zero guard (:126).
- `Rand.fromSeed(seed)` (:131-133); the rand.md Key API: `float()` = one word / 2^32 (:153-155),
  `int(bound)` rejection sampling with `limit = UINT32 - (UINT32 % n)` (:162-173), `choice`
  (:176-179, undefined on empty), `shuffle` Fisher-Yates over a copy (:182-190).
- `workerSeed(seed, worker)` (:190-193) mixes the seed with the worker index only — no worker
  count, no clock; `workerRand` (:196-198) is `new Rand(workerSeed(...))`.
- `sampleToken(logits, rand, options?)` (:212-248): empty -> -1; greedy branch (:217-228) picks
  the largest logit, lowest index on a tie, and consumes no draw; otherwise softmax at
  `temperature` (default 1) with the max subtracted (:230-241) and one `float()` draw against
  the cumulative weights (:242-246), last index as the fallback.
- A grep of `src/stdlib/rand/` for `Math.random`, `Date.now`, `new Date`, `performance.now`
  matches only the doc comment at :29. The one seed is the only source of randomness.

Acceptance test `tests/stdlib/rand/seed.test.ts` — "seed plumbing: same seed gives the same
tokens": two fresh generators on seed 42 give the same 64-int and 64-float sequences (:60-65),
the same 32 sampled token ids over a fixed 8-value logits vector (:68-73), the whole sampling
path run twice gives identical tokens (:76-82); worker 0's stream equals the 1-worker stream,
the four worker streams differ (:86-89); a different seed gives a different stream (:100-105);
the Key API is exercised (:107-133); the edges — `seedOf` truncation and wrap, greedy at
temperature 0, a tie to the lowest index, empty logits -> -1, one logit -> 0 (:135-147).

## Scope check

In brief: 3036bdf0 touches exactly the files brief §3 lists — `src/stdlib/rand/seed.ts` (new),
`tests/stdlib/rand/seed.test.ts` (new), `CHANGELOG.md:10` (one line) — plus the ledger status.
No `docs/setu-plan/**` path, no other source file, no `package*.json`, no new dependency, no
TODO, no commented-out code, no new diagnostic code (rand.md: error type none). Out of scope
and untouched: the fixed reduction order (WP-5.5.1), the repro test (WP-5.5.3), the guarantee
page (WP-5.5.4), the matmul/reduction kernels (WP-5.3.x), the pool and `-t` flag (WP-5.2.x),
atomics (WP-5.4.x), the random effect checker (LANG-093).

## Verifier block (quoted)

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

(`ops/verifies/WP-5.5.2.md`, round 046 verify; gate exit 0, 22 of 22 executed checks ok, 2609
tests / 2599 pass / 0 fail / 10 skipped, determinism byte-identical rebuild `b9fd0ebd…9780`.)

## Lane run

At head f9822af2: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/rand/seed.test.js` -> `# tests 4 / # pass 4 / # fail 0 / # skipped 0`. The
reviewer sub-agent read the diff, brief and both files, re-ran the four tests (4 pass) and
probed the generator (int rejection unbiased, no clock or `Math.random`), and returned 3
blockers + 3 nits. Two of its blockers were not sustained by the lane re-check: the CHANGELOG
entry is present at `CHANGELOG.md:10` (the sub-agent was given a source+test patch only), and
the vacuous `workerSeed` assertion at :90-94 is a nit (the module is a pure function of seed
and index, grepped for clock/`Math.random`, and the stream properties are asserted for real at
:88-89 and :104) — a test defect that does not break the acceptance claim. The remaining
findings are the six nits above.

## Ledger note

The round 046 verify commit f9822af2 wrote its ledger edit over the round 046 review commit
86be4c01 and set WP-5.4.3, WP-5.4.4 and WP-5.5.1 from `reviewed` back to `verified`. Nothing
in their scope changed since the review (`git diff 86be4c01..HEAD -- src` is empty; the only
new files are the WP-5.5.3 repro test and the WP-5.5.4 determinism test). Their round 046
review records stand; the lane restored those three to `reviewed` alongside WP-5.5.2.
