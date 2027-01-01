# Brief - WP-4.2.4: Path handling

**Package:** WP-4.2.4 - phase 4 - branch 4.2 (std.fs — files and paths) - estimate 2 engineer-days
**Risk:** low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.2, WP-4.2.4

## 1. Goal

Join and normalise on both separators.

Branch mission: Open, stat, read and map a file, with path handling that works on Windows and Linux.

## 2. What to build

Join and normalise on both separators.

## 3. Acceptance test

Ten path cases pass.

The test fails before the change and passes after. Metric this package moves: Cases 10.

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
