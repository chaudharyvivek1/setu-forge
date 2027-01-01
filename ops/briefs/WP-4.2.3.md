# Brief - WP-4.2.3: read_at

**Package:** WP-4.2.3 - phase 4 - branch 4.2 (std.fs — files and paths) - estimate 1 engineer-days
**Risk:** low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.2, WP-4.2.3

## 1. Goal

Read n bytes at an offset.

Branch mission: Open, stat, read and map a file, with path handling that works on Windows and Linux.

## 2. What to build

Read n bytes at an offset.

## 3. Acceptance test

Reads the last 16 bytes correctly.

The test fails before the change and passes after. Metric this package moves: Functions 1.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.2;
any plan document.

## 6. Dependencies

4.1

## 7. Open questions

- The package is estimated at 1 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
