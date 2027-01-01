# Brief - WP-4.3.1: Byte cursor

**Package:** WP-4.3.1 - phase 4 - branch 4.3 (std.io — binary readers and writers) - estimate 2 engineer-days
**Risk:** low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.3, WP-4.3.1

## 1. Goal

A cursor with position, limit and a read_u8.

Branch mission: A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu.

## 2. What to build

A cursor with position, limit and a read_u8.

## 3. Acceptance test

Position advances by one.

The test fails before the change and passes after. Metric this package moves: Methods 4.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.3;
any plan document.

## 6. Dependencies

4.2

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
