# Brief — WP-5.5.2: Seed plumbing

**Package:** WP-5.5.2 · area numeric · phase 5 · estimate 2 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.5.2.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.5, medium), 03-stdlib/rand.md (STD-040), 01-language/reference/random-effect.md (LANG-093), seed.

## 1. Goal
One seed controls sampling everywhere.

Branch mission (plan page): "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." Seed dependencies: 5.3. Seed metric: Cases 3.

## 2. Spec quotes
- "One seed controls sampling everywhere." — WP-5.5.2.md (Scope)
- "Same seed gives the same tokens." — WP-5.5.2.md (Acceptance)
- "A seeded generator is used in tests for replay." — 03-stdlib/rand.md (Notes, STD-040)
- "Tests replace it with a seeded handler." — random-effect.md (LANG-093, Meaning)
- "Seeded PRNG injected through the effect handler." — random-effect.md (Lowering to targets)
- "A pure function may not call random; determinism is part of the purity contract." — random-effect.md (Rules)
- "Random numbers behind the random effect." — 03-stdlib/rand.md (Purpose); Key API "int, float, choice, shuffle"; "| Effects | random |", "| Error type | none |" (At a glance)
- "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." — WP-5.5.2.md (branch 5.5 mission)

## 3. Files to touch
- `src/stdlib/rand/seed.ts` — new file: one seed value, a seeded PRNG (int, float, choice, shuffle —
  rand.md's Key API) and the sampling step that draws from it, so every sampling call takes its
  randomness from that one seed. No `src/stdlib/rand/` exists on ai/phase-4-5 today (grepped) —
  record the path you choose in the run note.
- `tests/stdlib/rand/seed.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.
The sampling step and `src/stdlib/num/` (WP-5.3.x) do not exist yet — 5.3.x are briefed, not implemented.

## 4. Acceptance test
`tests/stdlib/rand/seed.test.ts` — "seed plumbing: same seed gives the same tokens": one seed
(e.g. 42) produces the same int/float sequence on two fresh generators and the same sampled token
ids for a fixed logits vector; a different seed differs; the same seed at 1 and at 4 workers gives
the same sequence (each worker's stream derived from the one seed, never from a clock or
Math.random); two runs of the whole sampling path give identical tokens. Fails before (no module),
passes after. Metric: Cases 3.

## 5. Diagnostics
None: 03-stdlib/rand.md gives "| Error type | none |", and the 320-code catalogue has no seed
code. A seed that is not an integer is an open question, not a new E-code here.

## 6. Out of scope
Fixed reduction order (WP-5.5.1), the repro test (WP-5.5.3), the guarantee page (WP-5.5.4), the
matmul/reduction kernels (WP-5.3.x), the pool and -t flag (WP-5.2.x), atomics (WP-5.4.x),
std.rand beyond the seeded path, the random effect checker (LANG-093), any plan document.

## 7. Open questions
- Which PRNG? No plan page names an algorithm (xoshiro, PCG, splitmix64, ...); reproducibility
  across backends fixes the choice.
- How is the seed supplied — a CLI flag beside -t (WP-5.2.4), an argument to the sampling API, or
  the state of the random effect handler?
- "Everywhere": does one seed cover shuffle/choice (rand.md Key API) as well as sampling, and each
  worker's stream (a per-worker seed derived from the one seed)?
- Is sampling a std.rand function or a std.llm one? llm.md's Key API is "call, validate, repair,
  cost" — no sample.
- Are "tokens" the token ids WP-5.5.1 matches, and is there a model to sample from yet (no model
  runner in src)?
- **Size:** 2 engineer-days — one cycle once the sampling path exists.
