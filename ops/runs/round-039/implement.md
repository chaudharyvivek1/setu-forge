# implement — round 039

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.4.3 (Backend
emit) and WP-5.4.4 (Model documentation). WP-5.4.3 was taken this run (5.4 is medium risk, not the
high-risk tier 4.4, 4.5, 5.1, 5.2, 5.3).

## WP-5.4.3 — Backend emit (stdlib-sync)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 39)
- commit: `aaf4f3ac` on `ai/phase-4-5` (`feat(stdlib-sync): atomic emit on the Rust and C++
  backends` + `WP: WP-5.4.3`), cherry-picked onto the rewritten `origin/ai/phase-4-5` (`3b68b351`) before the push.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (node --test 2600 tests, 2590 pass, 0 fail,
  10 skipped; determinism byte-identical rebuild
  `2107edb4ec54c943a19c06bb8e66eb1c704c9cd587b82aeb814428ec51e00b3a`).
- files changed:
  - `src/backend/rust/atomic.ts` (new) — the Rust atomic mapping: `atomic[T]` ->
    `core::sync::atomic::AtomicI64`, the method table (`load` / `store` / `fetch_add`), the
    ordering map (`relaxed` -> `Ordering::Relaxed`, `acquire_release` -> `Ordering::AcqRel`,
    `seq_cst` -> `Ordering::SeqCst`, the default `SeqCst`), and the helper-text functions.
  - `src/backend/cpp/atomic.ts` (new) — the C++ counterpart: `std::atomic<std::int64_t>`,
    `std::memory_order_relaxed` / `_acq_rel` / `_seq_cst`, default `seq_cst`.
  - `src/backend/rust/emit.ts` — `atomicPlaces` per scope; an `atomic[T]` binding (type annotation)
    is tracked; `atomicCall` in `syncCall` emits the shim's atomic helpers with the ordering;
    `rustUsesAtomics` splices the atomics shim only when used; an atomic parameter, an ordering
    the emitter cannot read and `fetch_add` on `atomic[bool]` are reported E9102 naming the target.
  - `src/backend/cpp/emit.ts` — `atomic[T]` -> `std::atomic<std::int64_t>` in the type text,
    `syncClassOf` gains `Atomic`, `atomicCall` emits the `setu_rt::atomic_*` helpers with
    `std::memory_order_*`, the `<atomic>` header and shim are spliced only when used; the
    inexpressible forms are reported E9302 naming the target.
  - `src/backend/rust/runtime.ts` — `RUST_ATOMICS_SOURCE` (`core::sync::atomic::AtomicI64`,
    `Ordering`, `setu_atomic_new/load/store/fetch_add`), `runtimeLines({ atomics })`.
  - `src/backend/cpp/runtime.ts` — `CPP_ATOMICS_SOURCE` (`std::atomic<T>`, `std::memory_order_*`),
    `CPP_ATOMICS_HEADERS = ["atomic"]`, `runtimeLines({ atomics })`.
  - `CHANGELOG.md` — one line.
  - `tests/backend/rust-atomics.test.ts`, `tests/backend/cpp-atomics.test.ts` (new) — the
    acceptance tests: "rust atomics: emitter" / "cpp atomics: emitter" (the parity fixture: the
    Rust output contains `core::sync::atomic`, the C++ output `std::atomic`, both carry the same
    ordering name; compile-and-run subtests skip with a printed reason when `rustc` / `g++` is
    absent), "the atomic mapping", "what the target cannot express is reported, not faked",
    "the shim splice" (a module that uses no atomic is byte-identical to before).
  - `tests/fixtures/sync-atomics/01-counter.setu`, `02-flag.setu`, `03-default-ordering.setu` (new).
- test result: 54 tests, 52 pass, 0 fail, 2 skipped (no `rustc`, no `g++` on PATH — each skips
  with the printed reason).
- note: atomic function parameters are reported (E9102 / E9302) rather than emitted, since a Rust
  parameter is `&V` and a C++ parameter is by value; `atomic[bool]` load/store is emitted, its
  `fetch_add` is reported.
