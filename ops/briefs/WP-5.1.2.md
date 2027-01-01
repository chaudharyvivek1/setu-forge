# Brief - WP-5.1.2: Mutex

**Package:** WP-5.1.2 - phase 5 - branch 5.1 (std.sync — threads, mutex, channels) - estimate 2 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.1, WP-5.1.2

## 1. Goal

lock and unlock with a guard value.

Branch mission: The concurrency primitives the runtime needs, implemented over the platform threads of each backend.

## 2. What to build

lock and unlock with a guard value.

## 3. Acceptance test

The counter test is exact over 100k increments.

The test fails before the change and passes after. Metric this package moves: Functions 2.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.1;
any plan document.

## 6. Dependencies

none

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
