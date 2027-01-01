# Brief — WP-4.1.1: Allocator interface

**Package:** WP-4.1.1 · area stdlib-memory · phase 4 · estimate 2 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.1.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md and the seeded brief text kept below.

## 1. Goal
alloc, free, realloc with a size argument.

Branch mission (seed): "An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need."

## 2. Spec quotes
- "| 4.1 std.memory | medium | WP-4.1.1 - WP-4.1.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Medium = allocator, atomics, determinism." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "alloc, free, realloc with a size argument." — the package's scope line (seed)
- "A test allocates and frees 10k buffers." — the package's acceptance line (seed)
- "A bump arena and an explicit allocator parameter are the package that maps Setu's memory model, and they replace this shim's allocator rather than adding to it." — src/backend/zig/runtime.ts (Allocation)
- "No allocator that frees" — src/backend/wasm/runtime.ts (What this runtime is not)
- No page in docs/setu-plan/03-stdlib or 01-language specifies an allocator API; nothing else to quote.

## 3. Files to touch
- `src/stdlib/memory/allocator.ts` — new file (interface: alloc(size), free(ptr), realloc(ptr, size)).
- `tests/stdlib/memory/allocator.test.ts` — new file (the 10k alloc/free acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No `src/stdlib/` directory exists yet (see open questions).

## 4. Acceptance test
`tests/stdlib/memory/allocator.test.ts` — "allocator: alloc, free, realloc with a size argument":
10,000 buffers are allocated and freed; realloc keeps the old bytes and honours the new size;
the live-allocation count returns to zero. Fails before (no module), passes after. Metric: Functions 3.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no allocation
code. The only memory error type in the plan is StoreError (03-stdlib/memory.md), and that belongs
to the typed store (WP-082), not to this module.

## 6. Out of scope
Arena (WP-4.1.2), aligned allocation (WP-4.1.3), leak check in tests (WP-4.1.4), the typed store in
src/runtime/memory-store.ts (STD-057, WP-082), the wasm/zig runtime shims, the rest of branch 4.1,
any plan document.

## 7. Open questions
- No work package page exists for WP-4.1.1 (or any phase 4-5 package) under
  docs/setu-plan/07-engineering/workpackages/, and no spec page describes an allocator. Is the
  plan's 03-stdlib/memory.md (STD-057, "Typed memory stores with retrieval helpers") the
  std.memory this branch means? It is already implemented as src/runtime/memory-store.ts (WP-082).
- Where does the stdlib live? There is no src/stdlib/ directory; runtime modules sit in
  src/runtime/. Is `src/stdlib/memory/` the right home?
- How does alloc report failure — Option/Result, or an error type? No E-code and no error type is
  named for out-of-memory.
- What is a "pointer" in this TypeScript compiler repo: an offset into an ArrayBuffer, a handle,
  or a typed array?
- **Size:** 2 engineer-days; likely one cycle. First package of the branch — if the interface
  lands here, WP-4.1.2 and WP-4.1.3 build on it and must not change it silently.

## 8. Implementer note (round 3, ai/phase-4-5, commit 015009a)

Implemented as the brief's file list says: `src/stdlib/memory/allocator.ts`,
`tests/stdlib/memory/allocator.test.ts`, one `CHANGELOG.md` line. The open questions are answered
in `ops/runs/round-003/implement.md`: a pointer is an offset into a `Uint8Array` heap (0 = null),
errors are `RangeError` (no diagnostic code exists), 8-byte alignment fixed here (WP-4.1.3 owns
alignment control). The package's own tests are green; the gate is red on a pre-existing
release-checklist failure (`ledger-complete`) that is outside this brief — see the run report.
