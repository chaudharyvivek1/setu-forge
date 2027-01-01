# Brief - WP-4.4.1: mmap shim

**Package:** WP-4.4.1 - phase 4 - branch 4.4 (mmap and the GGUF reader) - estimate 3 engineer-days
**Risk:** high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Source:** Setu Forge AI Development Roadmap v1.0, phase 4, branch 4.4, WP-4.4.1

## 1. Goal

Map a file read-only and expose bytes.

Branch mission: Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights.

## 2. What to build

Map a file read-only and expose bytes.

## 3. Acceptance test

Mapping reads the first 16 bytes.

The test fails before the change and passes after. Metric this package moves: Platforms 2.

## 4. Files to touch

Not fixed here: pick the smallest set the change needs and record it in
`ops/runs/round-<NNN>/implement.md`. Never edit `docs/setu-plan/**`.

## 5. Out of scope

Anything outside this package's work package page; other work packages of branch 4.4;
any plan document.

## 6. Dependencies

4.2, 4.3

## 7. Open questions

- The package is estimated at 3 engineer-days; if it is bigger than one cycle, say so and
  split it in the note rather than growing the diff.
