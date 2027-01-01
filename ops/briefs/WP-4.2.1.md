# Brief - WP-4.2.1: File handle

**Package:** WP-4.2.1 - phase 4 - branch 4.2 (std.fs — files and paths) - estimate 2 engineer-days
**Risk:** low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.2, WP-4.2.1

## 1. Goal

open(path, mode) returns a handle.

Branch mission: Open, stat, read and map a file, with path handling that works on Windows and Linux.

## 2. What to build

open(path, mode) returns a handle.

## 3. Acceptance test

A file opens and closes.

The test fails before the change and passes after. Metric this package moves: Functions 2.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.2;
any plan document.

## 6. Dependencies

4.1

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
