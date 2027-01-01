# Brief — WP-5.4.2: Ordering annotations

**Package:** WP-5.4.2 · area stdlib-sync · phase 5 · estimate 2 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.4.2.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.4, medium), 01-language/reference/atomic.md (LANG-077), 03-stdlib/sync.md (STD-042), 02-compiler/ir/atomic_rmw.md (IR-075), 04-backends/rust.md and cpp.md, seed.

## 1. Goal
A parameter naming the ordering.

Branch mission (plan page): "One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both." Seed dependencies: 5.1. Seed metric: Orderings 3.

## 2. Spec quotes
- "A parameter naming the ordering." — WP-5.4.2.md (Scope)
- "Each ordering compiles on both backends." — WP-5.4.2.md (Acceptance)
- "Atomic operations are sequentially consistent unless the memory_order argument says otherwise." — atomic.md (Rules)
- "An atomic operation is sequentially consistent unless the memory_order argument says otherwise." — atomic.md (Edge cases and pitfalls)
- "The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour." — atomic.md (Edge cases and pitfalls)
- "Every primitive documents its fairness and memory order." — 03-stdlib/sync.md (Notes)
- "Any construct the target cannot express is a compile error naming the target (E8xxx), never a silent change." — 04-backends/rust.md, cpp.md (Limits)
- "Atomic add returning the old value." — 02-compiler/ir/atomic_rmw.md (Semantics)

## 3. Files to touch
- `src/typecheck/check.ts` — accept the optional memory_order argument on the atomic methods (load/store/fetch_add, WP-5.4.1) and check it against the allowed set; reject an unknown name.
- `src/sir/instructions.ts` — the atomic_rmw signature is `atomic_rmw %d = %a.fetch_add(%v) : int` (lines 1598-1604) with no ordering operand, and the verifier regex at src/sir/verify.ts:569 is `(%a).(method)(%v)`; extend both only if the ordering goes into the instruction (see open questions).
- `tests/typecheck/atomic-ordering.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited. No atomic code exists in src/typecheck today (grepped); WP-5.4.1 (atomic type) is briefed, not implemented.

## 4. Acceptance test
`tests/typecheck/atomic-ordering.test.ts` — "ordering annotations: each ordering compiles on both backends": for each ordering (3 — the seed metric "Orderings 3") `c.fetch_add(1, memory_order.<name>)` typechecks, lowers to SIR, and emits on both the Rust and C++ backends (WP-5.4.3) with the matching `Ordering::*` / `std::memory_order_*` name; an unknown ordering name is rejected; omitting the argument still means sequentially consistent. Fails before (no parameter), passes after. Metric: Orderings 3.

## 5. Diagnostics
None new. E6014 (atomic operation on a non-atomic type) and E6015 (data race on a shared field) already exist in 02-compiler/diagnostics/. An invalid ordering name has no code in the 320-code catalogue — a type error (E4xxx) or a new code is an open question, not decided here.

## 6. Out of scope
The atomic type and its three methods (WP-5.4.1), the backend emit (WP-5.4.3), the memory model page (WP-5.4.4), std.sync mutex/channel/once/barrier (WP-5.1.x), the thread pool and parallel matmul (WP-5.2.x, WP-5.3.x), determinism (WP-5.5.x), any plan document.

## 7. Open questions
- Which orderings are the seed's "Orderings 3"? The plan names only "the memory_order argument"; the usual trio is seq_cst, acquire/release, relaxed. The plan lists no names or spelling.
- Is the parameter spelled `memory_order` (atomic.md's word), and are its values bare identifiers (`.relaxed`) or strings?
- Does the ordering live in the SIR instruction (a third operand, changing IR-075's signature and the verify.ts regex) or in a side table? IR-075's page fixes the two-operand form.
- "Each ordering compiles on both backends" — is the backend emit part of this package or of WP-5.4.3? The seed's acceptance line names the backends; the backends are WP-5.4.3's scope.
- WP-5.4.1 is briefed, not implemented: is this package blocked until the atomic type lands?
- **Size:** 2 engineer-days; likely one cycle once WP-5.4.1 lands.
