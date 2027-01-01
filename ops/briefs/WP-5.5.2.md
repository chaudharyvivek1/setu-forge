# Brief - WP-5.5.2: Seed plumbing

**Package:** WP-5.5.2 - phase 5 - branch 5.5 (Deterministic scheduling and reproducibility) - estimate 2 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.5, WP-5.5.2

## 1. Goal

One seed controls sampling everywhere.

Branch mission: The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced.

## 2. What to build

One seed controls sampling everywhere.

## 3. Acceptance test

Same seed gives the same tokens.

The test fails before the change and passes after. Metric this package moves: Cases 3.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.5;
any plan document.

## 6. Dependencies

5.3

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
