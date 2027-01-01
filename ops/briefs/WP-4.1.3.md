# Brief - WP-4.1.3: Aligned allocation

**Package:** WP-4.1.3 - phase 4 - branch 4.1 (std.memory — allocator and arena) - estimate 1 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.1, WP-4.1.3

## 1. Goal

32-byte aligned buffers for SIMD.

Branch mission: An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need.

## 2. What to build

32-byte aligned buffers for SIMD.

## 3. Acceptance test

Address is aligned in a test.

The test fails before the change and passes after. Metric this package moves: Align 32.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.1;
any plan document.

## 6. Dependencies

none

## 7. Open questions

- The package is estimated at 1 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
