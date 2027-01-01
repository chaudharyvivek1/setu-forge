# Brief - WP-5.3.3: Parallel reduction

**Package:** WP-5.3.3 - phase 5 - branch 5.3 (Parallel matmul) - estimate 2 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 5, branch 5.3, WP-5.3.3

## 1. Goal

Parallel dot products for vector-matrix.

Branch mission: Split the output rows of matmul across the pool, with the same numeric result as the single-threaded kernel.

## 2. What to build

Parallel dot products for vector-matrix.

## 3. Acceptance test

Parity within 1e-5.

The test fails before the change and passes after. Metric this package moves: Kernels 1.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 5.3;
any plan document.

## 6. Dependencies

3.2, 5.2

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
