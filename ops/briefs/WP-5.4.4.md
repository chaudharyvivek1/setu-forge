# Brief - WP-5.4.4: Model documentation

**Package:** WP-5.4.4 - phase 5 - branch 5.4 (Atomics and memory ordering) - estimate 1 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.4, WP-5.4.4

## 1. Goal

One page stating what Setu guarantees.

Branch mission: One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both.

## 2. What to build

One page stating what Setu guarantees.

## 3. Acceptance test

Page published.

The test fails before the change and passes after. Metric this package moves: Pages 1.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.4;
any plan document.

## 6. Dependencies

5.1

## 7. Open questions

- The package is estimated at 1 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
