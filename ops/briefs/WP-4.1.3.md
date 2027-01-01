# Brief — WP-4.1.3: Aligned allocation

**Package:** WP-4.1.3 · area stdlib-memory · phase 4 · estimate 1 engineer-day · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.1.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md and the seeded brief text kept below.

## 1. Goal
32-byte aligned buffers for SIMD.

Branch mission (seed): "An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need."

## 2. Spec quotes
- "| 4.1 std.memory | medium | WP-4.1.1 - WP-4.1.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Medium = allocator, atomics, determinism." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "32-byte aligned buffers for SIMD." — the package's scope line (seed)
- "Address is aligned in a test." — the package's acceptance line (seed)
- "plus alignment control that the SIMD kernels need" — branch mission (seed)
- "the bump allocator: no free, every allocation is 8-byte aligned" — src/backend/wasm/runtime.ts ($__setu_alloc) — 8 bytes today, 32 is the ask
- No page in docs/setu-plan/03-stdlib or 01-language specifies alignment; nothing else to quote.

## 3. Files to touch
- `src/stdlib/memory/allocator.ts` — edit (WP-4.1.1): add an alignment argument to alloc, or a
  sibling `allocAligned(size, align)`; no change to the existing signature's default.
- `tests/stdlib/memory/aligned.test.ts` — new file (the alignment acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/memory/aligned.test.ts` — "aligned allocation: 32-byte buffers for SIMD":
a 32-byte-aligned allocation returns an address (byte offset) that is a multiple of 32, for sizes
1, 31, 32, 33 and 1024; the alignment holds on the second and third allocation after a 1-byte one;
a request with an alignment that is not a power of two is refused. Fails before (no alignment
argument), passes after. Metric: Align 32.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no alignment
code, so "refused" in the acceptance test is whatever error form WP-4.1.1 chooses (see open questions).

## 6. Out of scope
The base allocator interface (WP-4.1.1), the arena (WP-4.1.2), the leak check in tests (WP-4.1.4),
SIMD kernels themselves (branch 5.3), the typed store in src/runtime/memory-store.ts (STD-057,
WP-082), the wasm/zig runtime shim alignment, the rest of branch 4.1, any plan document.

## 7. Open questions
- No work package page exists for WP-4.1.3 under docs/setu-plan/07-engineering/workpackages/, and
  no spec page describes alignment: which alignments are allowed (8/16/32/64, powers of two only?),
  and is there a maximum?
- Does the arena (WP-4.1.2) also take an alignment, or only the general allocator?
- What is an "address" in this TypeScript repo — a byte offset into an ArrayBuffer, so the test
  asserts `offset % 32 === 0`?
- How is an invalid alignment reported (error value, Option, thrown)? No E-code exists.
- **Size:** 1 engineer-day; one cycle. Needs WP-4.1.1 landed first.
