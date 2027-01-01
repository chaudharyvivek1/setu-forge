# Brief - WP-4.1.1: Allocator interface

**Package:** WP-4.1.1 - phase 4 - branch 4.1 (std.memory — allocator and arena) - estimate 2 engineer-days
**Risk:** medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.1, WP-4.1.1

## 1. Goal

alloc, free, realloc with a size argument.

Branch mission: An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need.

## 2. What to build

alloc, free, realloc with a size argument.

## 3. Acceptance test

A test allocates and frees 10k buffers.

The test fails before the change and passes after. Metric this package moves: Functions 3.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.1;
any plan document.

## 6. Dependencies

none

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
