# Brief - WP-4.4.2: GGUF header parse

**Package:** WP-4.4.2 - phase 4 - branch 4.4 (mmap and the GGUF reader) - estimate 2 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.4, WP-4.4.2

## 1. Goal

Magic, version, tensor count, metadata count.

Branch mission: Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights.

## 2. What to build

Magic, version, tensor count, metadata count.

## 3. Acceptance test

Matches a reference parser.

The test fails before the change and passes after. Metric this package moves: Fields 4.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.4;
any plan document.

## 6. Dependencies

4.2, 4.3

## 7. Open questions

- The package is estimated at 2 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
