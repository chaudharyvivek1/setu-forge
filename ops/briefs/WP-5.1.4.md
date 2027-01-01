# Brief — WP-5.1.4: Backend emit

**Package:** WP-5.1.4 · area stdlib-sync · phase 5 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.1.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md (branch 5.1 std.sync, risk high),
docs/setu-plan/03-stdlib/sync.md, docs/setu-plan/04-backends/rust.md and cpp.md,
docs/setu-plan/01-language/reference/{mutex,channels}.md, and the seed below.

## 1. Goal
std::thread and std::thread for Rust.

Branch mission (seed): "The concurrency primitives the runtime needs, implemented over the platform threads of each backend."
Seed dependencies: none. Seed metric: Targets 2.

## 2. Spec quotes
- "| threads | std::thread |" — docs/setu-plan/04-backends/rust.md and cpp.md (Feature matrix) — the only two backends whose threads row is std::thread; this is the "Targets 2" the seed counts.
- "Emits enums, traits, Result, and uses Arc<Mutex<T>> for Shared." — rust.md (Mapping)
- "Emits value types, std::variant, std::expected, RAII for defer." — cpp.md (Mapping)
- "Every stable backend provides this module; the shim is listed in 04-backends." and "The module's own test suite runs on every stable backend." — sync.md (Target support, Acceptance checks)
- "Python: threading.Lock; Java: ReentrantLock; JS: a single-threaded no-op; Go: sync.Mutex." — mutex.md (Lowering to targets) — no Rust/C++ entry; "Go: chan; ..." — channels.md (Lowering to targets) — no Rust/C++ entry
- "Any construct the target cannot express is a compile error naming the target (E8xxx), never a silent change." — rust.md and cpp.md (Limits)
- "Same program runs on both." — the package's acceptance line (seed)

## 3. Files to touch
- `src/backend/rust/emit.ts`, `src/backend/rust/runtime.ts` — emit std.sync on the Rust backend:
  `std::thread::spawn` / `JoinHandle::join`, `std::sync::Mutex`, `std::sync::mpsc` channel,
  added to the emitted runtime shim (`RUNTIME_LINES`).
- `src/backend/cpp/emit.ts`, `src/backend/cpp/runtime.ts` — the C++20 side: `std::thread`,
  `std::mutex`, `std::condition_variable` / a bounded queue, added to `CPP_RUNTIME_SOURCE`.
- `src/backend/rust/concurrency.ts`, `src/backend/cpp/concurrency.ts` — new files, the mapping
  table, following `src/backend/go/concurrency.ts` and `src/backend/java/concurrency.ts`.
- `tests/backend/rust-threads.test.ts`, `tests/backend/cpp-threads.test.ts` — new files (the
  acceptance tests), shaped like `tests/backend/java-threads.test.ts` and `go-concurrency.test.ts`.
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/backend/rust-threads.test.ts` and `tests/backend/cpp-threads.test.ts` — "backend emit:
same program runs on both": one Setu fixture (a thread that increments a mutex-guarded counter,
joined) is emitted by `emitRustModule` and `emitCppModule`; each output re-parses with the
target's own parser and contains `std::thread`; where `rustc` / `g++` is on PATH the output is
compiled and run and both print the same result (like java-threads.test.ts: skip the compile
subtest when the toolchain is absent, never pass it silently). Fails before, passes after.
Metric: Targets 2.

## 5. Diagnostics
No new E-code. A construct the target cannot express is an E8xxx naming the target, never a silent change (rust.md, cpp.md Limits); the code is the backend's own `diagnostics.ts`. LockError (sync.md, At a glance) is the runtime error value, returned as a Result.

## 6. Out of scope
The std.sync module itself (WP-5.1.1–WP-5.1.3), the other backends' thread rows (js worker threads, py threading, go, java — already done or another package), the thread pool
(WP-5.2.x), parallel matmul (WP-5.3.x), atomics (WP-5.4.x), determinism (WP-5.5.x), the
concurrency checker `src/concurrency/check.ts`, any plan document.

## 7. Open questions
- No plan page exists. The seed line "std::thread and std::thread for Rust" reads as a typo for C++ and Rust (the two backends whose threads row is std::thread); confirm that the two targets are C++20 and Rust 1.80 and not, say, C++ and Zig (std.Thread).
- Neither rust.md nor cpp.md lists a std.sync shim in its Mapping — is the shim to be added to those pages (the plan is not editable here), or is its absence an oversight?
- Does this package also emit the language constructs (spawn/await, Mutex.with, channel) or only the std.sync functions? The HIR today has no spawn or channel node (see java-threads.test.ts header) — what does the fixture compile from?
- Which Rust types: `std::sync::Mutex` vs `Arc<Mutex<T>>` for Shared (rust.md Mapping); and how is `Send`/`Sync` checked on the emitted closure? On a backend with no threads (lua.md, php.md) is nothing emitted — is that checked by `when target`?
- **Size:** 2 engineer-days, high risk, two backends — may exceed one cycle. Proposed split: (a) Rust emit + its test, (b) C++ emit + its test. Orchestrator decides.
