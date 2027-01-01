# Brief — WP-4.1.4: Leak check in tests

**Package:** WP-4.1.4 · area stdlib-memory · phase 4 · estimate 2 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.1.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md and the seeded brief text kept below.

## 1. Goal
Count live allocations at test end.

Branch mission (seed): "An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need."

## 2. Spec quotes
- "| 4.1 std.memory | medium | WP-4.1.1 - WP-4.1.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Medium = allocator, atomics, determinism." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "Count live allocations at test end." — the package's scope line (seed)
- "Zero live allocations." — the package's acceptance line (seed)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/memory.md (Acceptance checks)
- "The module's own test suite runs on every stable backend." — docs/setu-plan/03-stdlib/memory.md (Acceptance checks)
- No plan page names a leak check. The only "leak" line is "Shared and Mutex map to Arc and Mutex with no leak." — docs/setu-plan/08-testing/T-035.md, the Rust backend, not this package.

## 3. Files to touch
- `src/stdlib/memory/allocator.ts` — edit (WP-4.1.1): add a live-allocation counter, e.g.
  `liveAllocations()` (alloc +1, free −1); no change to the alloc/free/realloc signatures.
- `tests/stdlib/memory/leak.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Builds on WP-4.1.1/4.1.2/4.1.3 code, which is briefed but not yet implemented (see open questions).

## 4. Acceptance test
`tests/stdlib/memory/leak.test.ts` — "leak check: zero live allocations at test end":
a body allocates 1,000 buffers and frees every one; `liveAllocations()` reads 0 at the end; a
second body that frees all but one fails and reports "1 live allocation". Fails before (no
counter), passes after. Metric: Checks 1.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no leak code,
and StoreError (docs/setu-plan/03-stdlib/memory.md) belongs to the typed store (WP-082). A leak is
a test assertion failure, not a compiler diagnostic.

## 6. Out of scope
The allocator (WP-4.1.1), arena (WP-4.1.2), aligned allocation (WP-4.1.3), the typed store in
src/runtime/memory-store.ts (STD-057, WP-082), the wasm/zig runtime shims, the rest of branch 4.1,
any plan document.

## 7. Open questions
- Blocked until WP-4.1.1 is implemented: no `src/stdlib/memory/` exists yet (as of round 004 all
  three predecessors are `briefed`, none `implemented`). If the directory is still absent this
  package cannot start — report that rather than creating a second allocator.
- What does an arena (WP-4.1.2) count as? `reset()` frees every allocation at once — does the
  counter drop to zero on reset?
- Is the counter process-wide (a module global, so parallel test files share it) or per allocator
  instance? The acceptance test assumes one test file runs alone.
- "Metric: Checks 1" — no plan page defines that metric; what does it count?
- **Size:** 2 engineer-days; one cycle once WP-4.1.1 lands.
