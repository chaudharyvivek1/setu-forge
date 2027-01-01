# Brief - WP-4.5.1: View type

**Package:** WP-4.5.1 - phase 4 - branch 4.5 (Buffer views and lifetime safety) - estimate 3 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.5, WP-4.5.1

## 1. Goal

buffer_view[T] with offset and length.

Branch mission: Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code.

## 2. What to build

buffer_view[T] with offset and length.

## 3. Acceptance test

A view reads the parent's bytes.

The test fails before the change and passes after. Metric this package moves: Types 1.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.5;
any plan document.

## 6. Dependencies

4.1, 4.4

## 7. Open questions

- The package is estimated at 3 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
