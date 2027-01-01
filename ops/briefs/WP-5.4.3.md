# Brief — WP-5.4.3: Backend emit

**Package:** WP-5.4.3 · area stdlib-sync · phase 5 · estimate 2 engineer-days · risk medium
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-5.4.3.md (on ai/phase-4-5 since c244051f)
**Source:** the plan page, ops/ROADMAP-PHASE-4-5.md (branch 5.4, medium), 01-language/reference/atomic.md (LANG-077), 03-stdlib/sync.md (STD-042), 02-compiler/ir/atomic_rmw.md (IR-075), 04-backends/rust.md (BACK-006) and cpp.md (BACK-008), seed.

## 1. Goal
std::atomic and core::sync::atomic.

Branch mission (plan page): "One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both." Seed dependencies: 5.1. Seed metric: Targets 2.

## 2. Spec quotes
- "std::atomic and core::sync::atomic." — WP-5.4.3.md (Scope)
- "Parity test on both." — WP-5.4.3.md (Acceptance)
- "Java: AtomicInteger; Go: sync/atomic; JS: Atomics on SharedArrayBuffer; Python: a lock-backed wrapper." — atomic.md (Lowering to targets) — no Rust or C++ entry; the two names come from the scope line and the branch mission
- "Atomic add returning the old value." — 02-compiler/ir/atomic_rmw.md (Semantics); the opcode is declared at src/sir/instructions.ts:1598-1604 and no backend emits it today (grepped src/backend)
- "AtomicInteger or sync/atomic." — 02-compiler/ir/atomic_rmw.md (Lowering per target)
- "| threads | std::thread |" — rust.md, cpp.md (Feature matrix) — the only two backends with std::thread; neither matrix has an atomics row
- "Any construct the target cannot express is a compile error naming the target (E8xxx), never a silent change." — rust.md, cpp.md (Limits)
- "Every primitive documents its fairness and memory order." — 03-stdlib/sync.md (Notes)

## 3. Files to touch
- `src/backend/rust/emit.ts` — emit the atomic ops as `core::sync::atomic::AtomicI64` (or AtomicUsize) load/store/fetch_add with `Ordering::*`, plus the shim line in `src/backend/rust/runtime.ts`.
- `src/backend/cpp/emit.ts`, `src/backend/cpp/runtime.ts` — `std::atomic<int64_t>` with `std::memory_order_*` and fetch_add.
- `src/backend/rust/atomic.ts`, `src/backend/cpp/atomic.ts` — new mapping tables, shaped like the concurrency mappings the WP-5.1.4 brief proposes.
- `tests/backend/rust-atomics.test.ts`, `tests/backend/cpp-atomics.test.ts` — new files (the acceptance tests).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/backend/rust-atomics.test.ts` and `tests/backend/cpp-atomics.test.ts` — "backend emit: parity test on both": one fixture (`atomic[int]` with load, store, fetch_add — WP-5.4.1) is emitted by `emitRustModule` and `emitCppModule`; the Rust output contains `core::sync::atomic` and the C++ output `std::atomic`, and both carry the same ordering name (WP-5.4.2); where `rustc` / `g++` is on PATH the outputs compile and run and print the same result (skip the compile subtest when the toolchain is absent, never pass it silently). Fails before (no emit), passes after. Metric: Targets 2.

## 5. Diagnostics
No new E-code. An E8xxx naming the target is the guard for a construct the target cannot express (rust.md, cpp.md Limits); LockError (sync.md, At a glance) is the runtime error value.

## 6. Out of scope
The atomic type and its methods (WP-5.4.1), the ordering parameter (WP-5.4.2), the memory model page (WP-5.4.4), the other backends' atomics (Java AtomicInteger, Go sync/atomic, JS Atomics, Python lock — atomic.md names them, another package), std.sync primitives (WP-5.1.x), thread pool (WP-5.2.x), parallel matmul (WP-5.3.x), determinism (WP-5.5.x), any plan document.

## 7. Open questions
- atomic.md's "Lowering to targets" lists Java, Go, JS and Python only — no Rust or C++ line. The two names come from the WP page's scope line; confirm the targets are C++20 and Rust 1.80 and not, say, Zig's std.atomic.
- Neither rust.md nor cpp.md has an atomics row in its Feature matrix; is that an oversight in the plan (not editable here)?
- Which Rust type: AtomicI64 vs AtomicUsize/AtomicPtr, given atomic.md says "int, bool and pointer-sized values"? C++: std::atomic<int64_t> or std::atomic<int>?
- Which backend is the witness — the TS/JS backend is the only green one (T-TARGETS), and these two are beta; how is "compiles on both" tested when rustc/g++ may be absent?
- WP-5.4.1 and WP-5.4.2 are briefed, not implemented: is this package blocked until they land?
- **Size:** 2 engineer-days, two backends — may exceed one cycle. Proposed split: (a) Rust emit + test, (b) C++ emit + test. Orchestrator decides.
