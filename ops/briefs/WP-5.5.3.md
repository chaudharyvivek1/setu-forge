# Brief — WP-5.5.3: Repro test

**Package:** WP-5.5.3 · area numeric · phase 5 · estimate 1 engineer-day · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.5.3.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.5, medium), 06-verification/determinism.md
(VER-009), 08-testing/T-049.md, 00-overview/principles.md, seed.

## 1. Goal
A test that runs the model twice and compares.

Branch mission (plan page): "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." Seed dependencies: 5.3. Seed metric: Tests 1.

## 2. Spec quotes
- "A test that runs the model twice and compares." — WP-5.5.3.md (Scope)
- "Test passes." — WP-5.5.3.md (Acceptance); "The change has a test that fails before it and passes after it."
- "The test fails when the behaviour differs from the spec; a failing case is kept as a regression case." — 08-testing/T-049.md (Pass criteria)
- "A replayed run reproduces the same tool outputs." — 08-testing/T-049.md (What it checks)
- "The same input produces byte-identical output." — 06-verification/determinism.md (Claim, VER-009)
- "Token ids match at 1 and 4 threads." — WP-5.5.1.md (Acceptance)
- "Deterministic by default. The same source and the same compiler version produce byte-identical output. No timestamps, no map iteration order, no random names." — 00-overview/principles.md (5)
- "The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced." — WP-5.5.3.md (branch 5.5 mission)

## 3. Files to touch
- `tests/stdlib/num/repro.test.ts` — new file: the whole deliverable — run the same fixed input
  through the model path twice and assert the token ids are equal.
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.
No model runner, logits or token-id code exists in src or tests today (grepped); WP-5.5.1
(fixed reduction order) and WP-5.5.2 (seed plumbing) are briefed, not implemented (see open questions).

## 4. Acceptance test
`tests/stdlib/num/repro.test.ts` — "repro: the same input produces the same token ids twice": a
fixed prompt and a fixed seed run through the sampling/forward path twice give an identical
token-id list, and the same at 1 and at 4 threads (the WP-5.5.1 guarantee); a deliberately
perturbed run (a different seed) differs, so the test can fail. A failing case is kept as a
regression case (T-049). Fails before (no path to run), passes after. Metric: Tests 1.

## 5. Diagnostics
None: this package is a test only. A failing run is an assertion failure, not an E-code; the
catalogue (02-compiler/diagnostics/INDEX.md) has no determinism code.

## 6. Out of scope
The fixed reduction order (WP-5.5.1), seed plumbing (WP-5.5.2), the guarantee page (WP-5.5.4), the
model, kernels and pool (WP-5.3.x, WP-5.2.x), the 10M-model fixture (that is WP-4.5.4), any plan document.

## 7. Open questions
- What is "the model"? No model runner exists in the repo; is the test over a small fixture model,
  the WP-5.3.x matmul kernel, or a stub with a fixed logits vector?
- "Twice" — two runs at the same thread count, or one at 1 and one at 4 threads (WP-5.5.1's
  acceptance)? Both?
- Where do the expected token ids come from — a checked-in golden list, or only the two runs
  compared with each other?
- Run time: how big an input keeps the test inside the normal test budget (the 10M model is
  WP-4.5.4's fixture)?
- Does the test live in tests/stdlib/num/ (beside the 5.3.x kernels) or another directory — no
  plan page names a path.
- **Size:** 1 engineer-day — one cycle once WP-5.5.1 and WP-5.5.2 land.
