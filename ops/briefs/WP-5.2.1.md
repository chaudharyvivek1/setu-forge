# Brief - WP-5.2.1: Pool

**Package:** WP-5.2.1 - phase 5 - branch 5.2 (Thread pool and work stealing) - estimate 3 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.2, WP-5.2.1

## 1. Goal

A pool with a fixed size and a submit call.

Branch mission: A pool sized to the physical core count that keeps threads alive between tokens, with a work-stealing queue for uneven rows.

## 2. What to build

A pool with a fixed size and a submit call.

## 3. Acceptance test

Tasks run and complete.

The test fails before the change and passes after. Metric this package moves: Functions 2.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.2;
any plan document.

## 6. Dependencies

5.1

## 7. Open questions

- The package is estimated at 3 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
