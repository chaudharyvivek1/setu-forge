# Brief — WP-5.5.1: Fixed reduction order

**Package:** WP-5.5.1 · area numeric · phase 5 · estimate 3 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.5.1.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.5, medium), 00-overview/principles.md,
06-verification/determinism.md (VER-009), 01-language/reference/parallel-for.md (LANG-084),
01-language/reference/random-effect.md (LANG-093), seed.

## 1. Goal
Reduce in a fixed order regardless of workers.

Branch mission (plan page): "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." Seed dependencies: 5.3. Seed metric: Cases 3.

## 2. Spec quotes
- "Reduce in a fixed order regardless of workers." — WP-5.5.1.md (Scope)
- "Token ids match at 1 and 4 threads." — WP-5.5.1.md (Acceptance)
- "The same input produces byte-identical output." — 06-verification/determinism.md (Claim, VER-009)
- "Deterministic by default. The same source and the same compiler version produce byte-identical output. No timestamps, no map iteration order, no random names." — 00-overview/principles.md (5)
- "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." — WP-5.5.1.md (branch 5.5 mission)
- "par for runs the iterations in parallel and waits for all of them to finish." — parallel-for.md (LANG-084, Meaning)
- "The body may only write to distinct indices; a shared write is rejected (E6021)." — parallel-for.md (Edge cases and pitfalls)
- "A pure function may not call random; determinism is part of the purity contract." — random-effect.md (LANG-093, Rules)

## 3. Files to touch
- `src/stdlib/num/reduce.ts` — edit (WP-5.3.3, briefed not implemented): add the fixed-order
  reduction — accumulate in a fixed index order (a fixed tree shape), not in worker completion
  order, so the result does not depend on the worker count; the parallel path stays beside it.
- `tests/stdlib/num/reduction-order.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.
No `src/stdlib/num/` exists on ai/phase-4-5 today (5.3.1–5.3.4 are briefed); no model runner,
logits or token-id code exists in src (grepped) — see open questions.

## 4. Acceptance test
`tests/stdlib/num/reduction-order.test.ts` — "fixed reduction order: token ids match at 1 and 4
threads": the same input reduced at 1 and at 4 workers gives the same values bit for bit (and the
same token ids from the sampling step); a 1000-term float sum is identical at every worker count
and equals the sequential sum in the fixed order; a known-order reference fixes what the fixed
order is. Fails before (result depends on worker completion order), passes after. Metric: Cases 3.

## 5. Diagnostics
None new. E6021 (parallel for writes the same index twice) is the checker's existing code
(02-compiler/diagnostics/E6021.md). No error type is named for this package.

## 6. Out of scope
Seed plumbing (WP-5.5.2), the repro test (WP-5.5.3), the guarantee page (WP-5.5.4), the parallel
reduction kernel and its 1e-5 parity (WP-5.3.3), row split and chunk sizing (WP-5.3.1, WP-5.3.2),
the benchmark page (WP-5.3.4), the pool and -t flag (WP-5.2.x), atomics (WP-5.4.x), any plan document.

## 7. Open questions
- What is "the model" and where are its "token ids"? No model runner, logits or sampling code
  exists in src or tests today; this is the first package to name one.
- Does "fixed order" mean a fixed-shape pairwise tree reduction (the same float rounding at every
  thread count) or a sequential fold? The page says only "a fixed order regardless of workers".
- Bit-identical across thread counts, or within a tolerance? WP-5.3.3's acceptance is "Parity
  within 1e-5"; this page says "match".
- Is 4 threads the WP-5.2.3 default on the reference laptop, and is that where "1 and 4" comes from?
- Does this package wait for WP-5.3.3 (parallel reduction) and WP-5.2.1 (pool) to be implemented?
- **Size:** 3 engineer-days — one cycle once 5.3 lands; if a model runner is built here too, split it out.
