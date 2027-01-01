# Brief - WP-5.3.4: Benchmark page

**Package:** WP-5.3.4 - phase 5 - branch 5.3 (Parallel matmul) - estimate 1 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.3, WP-5.3.4

## 1. Goal

Scaling table 1, 2, 4 threads.

Branch mission: Split the output rows of matmul across the pool, with the same numeric result as the single-threaded kernel.

## 2. What to build

Scaling table 1, 2, 4 threads.

## 3. Acceptance test

Page regenerates from results.

The test fails before the change and passes after. Metric this package moves: Pages 1.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.3;
any plan document.

## 6. Dependencies

3.2, 5.2

## 7. Open questions

- The package is estimated at 1 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
