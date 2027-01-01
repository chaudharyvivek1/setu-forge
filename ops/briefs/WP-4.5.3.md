# Brief - WP-4.5.3: Pass to a kernel

**Package:** WP-4.5.3 - phase 4 - branch 4.5 (Buffer views and lifetime safety) - estimate 2 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.5, WP-4.5.3

## 1. Goal

Kernels accept views as well as owned buffers.

Branch mission: Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code.

## 2. What to build

Kernels accept views as well as owned buffers.

## 3. Acceptance test

matmul runs on a view.

The test fails before the change and passes after. Metric this package moves: Kernels 3.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.5;
any plan document.

## 6. Dependencies

4.1, 4.4

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
