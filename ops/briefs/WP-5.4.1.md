# Brief — WP-5.4.1: Atomic type

**Package:** WP-5.4.1 · area stdlib-sync · phase 5 · estimate 3 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.4.1.md (added on main by `eff2daae`, round 13; not yet on ai/phase-4-5).
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md, 01-language/reference/atomic.md (LANG-077) and shared-state.md (LANG-081), 03-stdlib/sync.md (STD-042), 02-compiler/ir/atomic_rmw.md (IR-075), seed.

## 1. Goal
`atomic[int]` with load, store and fetch_add.

Branch mission (plan page): "One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both."
Seed dependencies: 5.1. Seed metric: Methods 3. Seed acceptance: "Counter test is exact."

## 2. Spec quotes
- "atomic[int] with load, store, fetch_add." — WP-5.4.1.md (Scope)
- "Counter test is exact." — WP-5.4.1.md (Acceptance); "The change has a test that fails before it and passes after it."; "The docs page for the changed behaviour is updated in the same pull request."
- "let counter: atomic[int] = 0" / "counter.fetch_add(1)" — atomic.md (Syntax)
- "Atomics provide lock-free read-modify-write on int, bool and pointer-sized values." — atomic.md (Meaning)
- "Atomic operations are sequentially consistent unless the memory_order argument says otherwise." — atomic.md (Rules): the default is seq_cst; ordering arguments are WP-5.4.2
- "Mutating a Shared[T] field requires a mutex or an atomic; a plain write is E6006." — shared-state.md (Pitfalls)
- "Every primitive documents its fairness and memory order." — 03-stdlib/sync.md (Notes)
- "Atomic add returning the old value." — 02-compiler/ir/atomic_rmw.md (Semantics); the opcode is already declared: src/sir/instructions.ts:1598-1604

## 3. Files to touch
- `src/typecheck/decls.ts` — add `["atomic", 1]` to STANDARD_TYPE_ARITY (the generic type table, LANG-013/LANG-102) so `atomic[int]` resolves.
- `src/typecheck/check.ts` — the member/method table for the atomic type: `load`, `store`, `fetch_add` (the Option methods sit at check.ts:1673 as the pattern to follow).
- `src/types/types.ts` — only if `atomic[T]` needs its own kind rather than a named type.
- `tests/typecheck/atomic-type.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.
Nothing named atomic exists in src/typecheck today (grepped). The SIR opcode `atomic_rmw` and its verifier rule (src/sir/verify.ts:569) already exist — reuse them, do not add a second opcode.

## 4. Acceptance test
`tests/typecheck/atomic-type.test.ts` — "atomic type: the counter test is exact": the program `let c: atomic[int] = 0` with `c.fetch_add(1)` compiles and typechecks; `load()` gives int, `store(v)` takes int, `fetch_add(n)` takes int; `atomic[int]` with a string argument is rejected; a method not in {load, store, fetch_add} is rejected. Fails before (unknown type `atomic`), passes after. Metric: Methods 3.

## 5. Diagnostics
None new. A plain write to a Shared field is E6006 (02-compiler/diagnostics/E6006.md), already documented. atomic.md lists E6003 and E6012 under "Related codes", but those pages are "Use after move" and "Task outlives its task group" — neither is an atomic error; do not add a new code here.

## 6. Out of scope
Memory-order annotations (WP-5.4.2), the backend emit of the atomic ops (WP-5.4.3), the memory model documentation page (WP-5.4.4), the std.sync primitives (WP-5.1.x), the thread pool and parallel matmul (WP-5.2.x, WP-5.3.x), the `Shared[T]` type (LANG-081), the IR `atomic_rmw` page (already implemented), any plan document.

## 7. Open questions
- The plan page names the type and three methods, not where it lives. Is `atomic` a generic standard type in STANDARD_TYPE_ARITY, or a std.sync module type (sync.md Key API lists "atomic")?
- "int, bool and pointer-sized values" (atomic.md) but the scope line says `atomic[int]` only — do `atomic[bool]` and `atomic[ptr]` land here or later?
- Is `load()`/`store(v)`/`fetch_add(n)` the exact spelling (atomic.md's example uses fetch_add), and what do load/store return — a value, or a Result with LockError (sync.md Error type)?
- Does this package lower to SIR at all, or is it type-level only, with WP-5.4.3 emitting?
- Which backend is the witness for the test — the TS/JS backend is the only green one (T-TARGETS)?
- **Size:** 3 engineer-days — the largest of branch 5.4; if the type, its methods and the lowering all land here, split type+methods (this package) from the emit (WP-5.4.3).
