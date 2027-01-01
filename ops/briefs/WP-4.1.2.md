# Brief — WP-4.1.2: Arena

**Package:** WP-4.1.2 · area stdlib-memory · phase 4 · estimate 2 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.1.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md and the seeded brief text kept below.

## 1. Goal
A bump arena with a reset.

Branch mission (seed): "An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need."

## 2. Spec quotes
- "| 4.1 std.memory | medium | WP-4.1.1 - WP-4.1.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Medium = allocator, atomics, determinism." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "A bump arena with a reset." — the package's scope line (seed)
- "Reset frees everything in one call." — the package's acceptance line (seed)
- "A bump arena and an explicit allocator parameter are the package that maps Setu's memory model, and they replace this shim's allocator rather than adding to it." — src/backend/zig/runtime.ts (Allocation)
- "the bump allocator: no free, every allocation is 8-byte aligned" — src/backend/wasm/runtime.ts ($__setu_alloc)
- "No allocator that frees" — src/backend/wasm/runtime.ts (What this runtime is not)
- No page in docs/setu-plan/03-stdlib or 01-language specifies an arena; nothing else to quote.

## 3. Files to touch
- `src/stdlib/memory/arena.ts` — new file (bump pointer, alloc, reset; the arena of the branch).
- `tests/stdlib/memory/arena.test.ts` — new file (the reset acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
- `src/backend/wasm/runtime.ts` — the shim's own bump allocator is NOT replaced here (see out of scope).

## 4. Acceptance test
`tests/stdlib/memory/arena.test.ts` — "arena: bump allocation and reset":
a run of allocations advances the bump pointer without overlap; one `reset()` call makes every
allocation from that arena dead (live-allocation count 0) and the next allocation reuses the same
memory; reset on an empty arena is a no-op. Fails before (no module), passes after. Metric: Calls 2.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no arena or
allocation code. No error type is named for an arena in the plan.

## 6. Out of scope
The allocator interface (WP-4.1.1), aligned allocation (WP-4.1.3), the leak check in tests
(WP-4.1.4), the typed store in src/runtime/memory-store.ts (STD-057, WP-082), replacing the
wasm/zig runtime shim allocators, the rest of branch 4.1, any plan document.

## 7. Open questions
- No work package page exists for WP-4.1.2 under docs/setu-plan/07-engineering/workpackages/, and
  no spec page describes an arena. Does the arena implement the WP-4.1.1 allocator interface
  (alloc/free/realloc with a size argument), or is it a separate type with `alloc` and `reset`?
- Alignment of arena allocations is not stated; the wasm shim aligns to 8 bytes. Does the arena
  take an alignment argument (WP-4.1.3), or is 32 bytes fixed here?
- Reset semantics: does `reset()` reuse the same buffer (pointers stay valid but now dead), and is
  it a no-op on an empty arena? Does anything count live allocations, or is that WP-4.1.4?
- Growth: one fixed-size buffer sized at construction, or chunks added on demand?
- **Size:** 2 engineer-days; likely one cycle. Depends on WP-4.1.1's interface decision.

## 8. Implementer note (round 3, ai/phase-4-5, commit 015009a)

Implemented as the brief's file list says: `src/stdlib/memory/arena.ts`,
`tests/stdlib/memory/arena.test.ts`, one `CHANGELOG.md` line. The arena is a separate type with
`alloc` and `reset` (it does not implement the WP-4.1.1 `Allocator` interface), one fixed buffer
sized at construction, 8-byte alignment fixed, `reset()` is a no-op on an empty arena. The
package's own tests are green; the gate is red on a pre-existing release-checklist failure
(`ledger-complete`) that is outside this brief — see `ops/runs/round-003/implement.md`.
