# Brief - WP-5.5.3: Repro test

**Package:** WP-5.5.3 - phase 5 - branch 5.5 (Deterministic scheduling and reproducibility) - estimate 1 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.5, WP-5.5.3

## 1. Goal

A test that runs the model twice and compares.

Branch mission: The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced.

## 2. What to build

A test that runs the model twice and compares.

## 3. Acceptance test

Test passes.

The test fails before the change and passes after. Metric this package moves: Tests 1.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.5;
any plan document.

## 6. Dependencies

5.3

## 7. Open questions

- The package is estimated at 1 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
