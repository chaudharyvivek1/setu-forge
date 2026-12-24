# Phase 2 — complete

**When:** 2026-12-24. **Result:** 22/22 phase-2 work packages merged; 632 tests; gate green.

## What landed in phase 2

- effects: capability check (WP-034), effect checker (WP-033)
- contracts: proof obligations (WP-035)
- backends: Python (WP-036, WP-037), TypeScript (WP-038, WP-039)
- summary: format/emitter (WP-040), cache + hash (WP-041), stale detector (WP-126)
- incremental: query graph (WP-044), content hashing (WP-045)
- build driver + target selection (WP-046), CLI check/build/run/explain (WP-047), fmt (WP-048)
- benchmark: task set + grader (WP-042), report v1 (WP-043) — 43.6% saving on the fixture set
- long-task tooling: ledger (WP-111, WP-112, WP-113), checkpoint (WP-114), gate runner (WP-118)

## Exit criteria (plan roadmap phase 2)

- three targets green: JS (WP-026/027/028), Python (WP-036/037), TypeScript (WP-038/039) ✓
- token benchmark shows a saving: measured 43.6% on 3 tasks — below the 55% claim; the report
  states this plainly (v1 measures only the module summary)
- module summaries: WP-040/041/126 ✓

## Open gaps

- Python backend: structs/enums still E8971; TS backend: match/defer E8952
- new diagnostic tables (effects, capabilities, contracts, py, ts) not registered in the
  style checker — their titles break the style guide as written
- 19 plan E30xx/E40xx codes unimplemented; 5 implemented codes have no plan page
- HIR/JS backend do not lower `?` or `if let` (E2903)
- the conformance runner judges run cases on "emitted", not type-clean
