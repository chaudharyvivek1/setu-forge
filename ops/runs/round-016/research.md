# Research — round 016

- WP-5.5.1 — picked pending; brief `ops/briefs/WP-5.5.1.md`; acceptance test `tests/stdlib/num/reduction-order.test.ts` — "fixed reduction order: token ids match at 1 and 4 threads" (the same input reduced at 1 and at 4 workers gives the same values bit for bit and the same sampled token ids; a 1000-term float sum is identical at every worker count and equals the sequential sum in the fixed order; a known-order reference fixes the order).
- WP-5.5.2 — picked pending; brief `ops/briefs/WP-5.5.2.md`; acceptance test `tests/stdlib/rand/seed.test.ts` — "seed plumbing: same seed gives the same tokens" (one seed gives the same int/float sequence and the same sampled token ids for a fixed logits vector; a different seed differs; the same seed at 1 and 4 workers gives the same sequence; two runs give identical tokens).
- WP-5.5.3 — picked pending; brief `ops/briefs/WP-5.5.3.md`; acceptance test `tests/stdlib/num/repro.test.ts` — "repro: the same input produces the same token ids twice" (a fixed prompt and seed run twice give an identical token-id list, and the same at 1 and 4 threads; a perturbed seed differs; a failing case is kept as a regression case, T-049).

All three briefs existed in seeded form and were tightened, not rewritten: verified against
ops/ROADMAP-PHASE-4-5.md (branch 5.5 determinism, risk medium), the plan pages
docs/setu-plan/07-engineering/workpackages/WP-5.5.1-3.md (on ai/phase-4-5 since c244051f),
docs/setu-plan/00-overview/principles.md (principle 5, deterministic by default),
docs/setu-plan/06-verification/determinism.md (VER-009), docs/setu-plan/03-stdlib/rand.md
(STD-040), docs/setu-plan/01-language/reference/random-effect.md (LANG-093),
docs/setu-plan/01-language/reference/parallel-for.md (LANG-084), docs/setu-plan/08-testing/T-049.md,
and the branch code: no src/stdlib/num, no src/stdlib/rand, no model runner or sampling code in
src (grepped). Each brief is 60 lines or fewer.

Round note: `python3 tools/cycle.py round` on ai/phase-4-5 prints 13 (branch state.json lags
main, which is at round 16, last_round 15 ended 12:01:52Z); round-015/research.md does not
exist, so this log is filed as round-016. WP-5.5.4 stays pending (lane limit 3). No code here;
no plan document edited.
