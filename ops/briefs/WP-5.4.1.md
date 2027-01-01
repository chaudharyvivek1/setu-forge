# Brief - WP-5.4.1: Atomic type

**Package:** WP-5.4.1 - phase 5 - branch 5.4 (Atomics and memory ordering) - estimate 3 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.4, WP-5.4.1

## 1. Goal

atomic[int] with load, store, fetch_add.

Branch mission: One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both.

## 2. What to build

atomic[int] with load, store, fetch_add.

## 3. Acceptance test

Counter test is exact.

The test fails before the change and passes after. Metric this package moves: Methods 3.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.4;
any plan document.

## 6. Dependencies

5.1

## 7. Open questions

- The package is estimated at 3 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
