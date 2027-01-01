# implement — round 027

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.1.4
(Backend emit) and WP-5.2.1 (Pool). Both sit in the high-risk tier (5.1, 5.2), so one package
per run: WP-5.1.4 is this run's package only; WP-5.2.1 and the rest are left for the next runs.

origin/ai/phase-4-5 was force-updated twice while this run was in flight (round-027 verify
`add1ed27`, round-027 review `2c223706`); the commit was rebased onto `2c223706` and the gate
re-run green on the rebased head (source files identical to the verified tree — only ops/ files
moved) before the push.

## WP-5.1.4 — Backend emit (std.sync on the Rust and C++ backends)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 27)
- commit: `978cb8a0` on `ai/phase-4-5` (code, tests, fixtures, CHANGELOG); the ledger and this
  report in the `chore(ledger)` commit that follows it
- files changed:
  - `src/backend/rust/concurrency.ts` (new) — `RUST_CONCURRENCY_MAPPING` (the construct ->
    emitted form -> helpers table), the emitter-level `rustThreadSpawn` / `rustThreadJoin` /
    `rustMutexNew` / `rustMutexWith` / `rustMutexValue` / `rustChannelNew` / `rustChannelSend` /
    `rustChannelRecv` / `rustChannelClose`, and `rustUsesSync`
  - `src/backend/rust/runtime.ts` — `RUST_CONCURRENCY_SOURCE` (std::thread::spawn and
    JoinHandle::join behind a thread table, `setu_mutex_*` over the existing
    `V::Shared(Arc<std::sync::Mutex<V>>)`, a `std::sync::mpsc::sync_channel` channel) and
    `runtimeLines({ concurrency: true })` / `runtimeDefines({ concurrency: true })`
  - `src/backend/rust/emit.ts` — dispatch for `Mutex.new`, `m.with`, `m.value`, `Thread.spawn`,
    `t.join`, `channel[T](capacity: n)`, `c.send` / `c.recv` / `c.close`; the concurrency block
    is spliced only when the module uses std.sync
  - `src/backend/cpp/concurrency.ts` (new) — `CPP_CONCURRENCY_MAPPING` and the emitter-level
    `cppThreadSpawn` / `cppMutexNew` / `cppMutexType` / `cppChannelNew` / `cppChannelType` /
    `cppSyncMethodCall` / `cppUsesSync`
  - `src/backend/cpp/runtime.ts` — `CPP_CONCURRENCY_SOURCE` (`setu_rt::Mutex<T>`,
    `setu_rt::Channel<T>` over std::mutex + std::condition_variable, std::thread spawn/join),
    `CPP_CONCURRENCY_HEADERS`, `runtimeLines({ concurrency: true })`
  - `src/backend/cpp/emit.ts` — the same dispatch, the conditional header list and shim splice,
    and the type inference for `Mutex<T>` / `Channel<T>` / `Thread`
  - `tests/backend/rust-threads.test.ts`, `tests/backend/cpp-threads.test.ts` (new)
  - `tests/fixtures/sync-threads/01-counter.setu`, `02-spawn-closure.setu`,
    `03-channels.setu` (new; the same fixture source for both backends — "same program runs on
    both")
  - `CHANGELOG.md` — one line. No dependency added, no new E-code, `docs/setu-plan/**` untouched.
- tests:
  - "rust threads: emitter" / "cpp threads: emitter" — the acceptance test: `01-counter.setu` (a
    thread that increments a mutex-guarded counter, joined) is emitted by `emitRustModule` and
    `emitCppModule` with no diagnostic, the emitted text carries `std::thread` (and
    `std::sync::Mutex` / `std::mutex`), the structural re-parse of the emitted file is clean, and
    the compile-and-run subtest runs `rustc` / `g++` when the toolchain is on `PATH` and is
    `{ skip }` when it is not
  - "rust threads: the concurrency mapping" / "cpp threads: the concurrency mapping" — the
    mapping table and the emitter-level functions
  - "rust threads: the Send limit is reported, not faked" — a closure passed to `Thread.spawn` is
    E9102 naming the target, never emitted as code that cannot compile
  - "rust threads: the shim splice" — `runtimeLines({ concurrency: true })` appends the block and
    `runtimeLines()` is byte-identical to the base shim
- failing-first evidence: at base `2c223706` the brief's fixture shape emitted
  `E9104 ... (method 'new' / 'with' / 'spawn' / 'join')` on Rust and `E9305 ... (name 'Mutex')`
  on C++, with `setu_method_call(&Mutex, "new", ...)` / `setu_rt::unsupported(...)` in the text.
  With the two new test files in and the emitters still unwired the run was
  `# tests 40  # pass 17  # fail 21  # skipped 2`
  (`01-counter.setu: emitted Rust must contain "let m = setu_mutex_new(&V::Int(0));"`). After the
  wiring: `node --test dist/tests/backend/rust-threads.test.js
  dist/tests/backend/cpp-threads.test.js` -> 40 tests, 38 pass, 0 fail, 2 skipped (the two
  compile-and-run subtests: no `rustc` and no `g++` in this sandbox).
- gate: `bash tools/verify.sh` -> exit 0, VERIFY PASSED (typecheck, build, 2502 tests /
  2494 pass / 0 fail / 8 skipped, the docs and registry checks, byte-identical rebuild).

### Limits a reviewer should know

- The Rust erased value `V` holds `Rc` (`List`, `Record`, `Func`, `Struct`) and is therefore not
  `Send`: no Setu value may cross a `std::thread` boundary. `Thread.spawn` accepts a module-level
  function item (`fn() -> V` is `Send`) and a closure argument is reported E9102 naming the
  target; `01-counter.setu` keeps the counter inside the function the thread runs for that reason,
  and says so in its header. Recorded in `RUST_CONCURRENCY_MAPPING` and in the emitter doc.
- A Rust thread handle and channel handle are ids into a shim-side table (the channel table is
  `thread_local!`, since it holds a `V`), not new `V` variants — the base shim is untouched.
- The syntax gaps of the plan's reference pages are recorded in the mapping tables, not invented:
  `spawn { ... }` is E2001 in the parser and `let (tx, rx) = channel[int](capacity: 16)` does not
  parse (the fixture binds the channel to one name); `channel[int](capacity: n)` itself does
  parse and the named `capacity` argument is consumed.
- The compile-and-run subtests are skipped, not passed: neither `rustc` nor `g++` exists in this
  sandbox, so the emitted Rust and C++ have not been compiled here.
