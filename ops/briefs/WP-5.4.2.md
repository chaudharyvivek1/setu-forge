# Brief - WP-5.4.2: Ordering annotations

**Package:** WP-5.4.2 - phase 5 - branch 5.4 (Atomics and memory ordering) - estimate 2 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.4, WP-5.4.2

## 1. Goal

A parameter naming the ordering.

Branch mission: One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both.

## 2. What to build

A parameter naming the ordering.

## 3. Acceptance test

Each ordering compiles on both backends.

The test fails before the change and passes after. Metric this package moves: Orderings 3.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.4;
any plan document.

## 6. Dependencies

5.1

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
