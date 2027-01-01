# WP-5.1.4 review

- **Package:** WP-5.1.4 — Backend emit (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ d7fa210d — implementing commit 7d9e8d7e (round 027): `src/backend/rust/concurrency.ts`
  (new, 410 lines), `src/backend/cpp/concurrency.ts` (new, 340 lines), `src/backend/{rust,cpp}/{emit,runtime}.ts`,
  `tests/backend/{rust,cpp}-threads.test.ts` (new, 543 + 546 lines), `tests/fixtures/sync-threads/*`
- **Reviewed:** 2027-01-01, round 028, review lane — first pass, then a second reviewer pass
  (independent reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md` `5.1 std.sync = high`)

## Verdict

**BLOCK** — 2 blockers.

## Findings

- [blocker] `src/backend/cpp/runtime.ts:461` — `Channel::send` waits on `closed_ || queue_.size() < capacity_`;
  with `capacity_ == 0` that predicate can never become true, so the first `send` blocks until `close()`
  and then fails with "the channel is closed". Capacity 0 is not an edge case: the emitter writes
  `std::size_t(0)` when the source omits the capacity (`src/backend/cpp/emit.ts:2074`) and
  `channel_new` does not clamp it (`src/backend/cpp/runtime.ts:494`), while the Rust side maps the same
  form to `sync_channel::<V>(0)` (`src/backend/rust/runtime.ts:1008`), a real rendezvous channel.
  `docs/setu-plan/01-language/reference/channels.md` ("buffered or unbuffered queues") and the C++
  mapping note at `src/backend/cpp/concurrency.ts:183` ("capacity 0 being an unbuffered rendezvous
  channel") both claim the rendezvous form works. The same Setu program therefore hangs on C++ and
  completes on Rust — the package's own acceptance line ("same program runs on both"). Fix: implement
  the rendezvous, or clamp the capacity to at least 1 and correct the note, or report an E-code naming
  the target instead of emitting a channel that blocks forever; add a capacity-0 fixture.

- [blocker] `src/backend/rust/runtime.ts:1075` + `src/backend/rust/emit.ts:620-623` and
  `src/backend/cpp/runtime.ts:120` + `src/backend/cpp/emit.ts:621-628` — the concurrency block is
  spliced only on the `runtime: "inline"` path. The exported runtime source a `runtime: "none"` caller
  is told to compile (`RUST_RUNTIME_SOURCE`, whose own comment at `runtime.ts:1073-1074` names that
  mode; `CPP_RUNTIME_SOURCE`) never contains the helpers and takes no `concurrency` option. Verified:
  `emitRustModule(hir, { runtime: "none" })` on `tests/fixtures/sync-threads/01-counter.setu` emits
  0 diagnostics and calls `setu_mutex_new` / `setu_mutex_with` / `setu_thread_spawn` /
  `setu_thread_join`, none of which `RUST_RUNTIME_SOURCE` defines; the C++ side is the same with
  `setu_rt::Mutex` / `mutex_new` and `CPP_RUNTIME_SOURCE`. That is emitted code that cannot compile,
  in a documented exported mode. Fix: give the source exports the same `{ concurrency }` option (or a
  second export) and have the emitter record that the mode needs it, or report a diagnostic when a
  std.sync module is emitted with `runtime: "none"`.

Nits (do not block; fix with the blockers if cheap):

- [nit] `src/backend/rust/concurrency.ts:349-359`, `src/backend/cpp/concurrency.ts:309-319` — the splice
  scan matches any member named `value`/`with`/`send`/`recv`/`close`/`join`/`spawn` whatever the
  receiver is, so a program with `struct P { value: int }` and `p.value` gets the whole concurrency
  block (and on C++ four extra headers). The "byte-identical output otherwise" claim
  (`src/backend/rust/runtime.ts:864-868`) holds only for modules that use none of those names.
- [nit] `src/backend/cpp/emit.ts:1343-1346` — `Thread.spawn(x)` emits `setu_rt::thread_spawn(x)` for any
  argument; `Thread.spawn(42)` is a hard error inside `<thread>` with no diagnostic, where Rust reports
  E9102 for the same program (`src/backend/rust/emit.ts:1565-1570`).
- [nit] `src/backend/cpp/runtime.ts:397-417, 454-491` — `Mutex` and `Channel` hold a `std::mutex` and are
  neither copyable nor movable; `let m2 = m` emits a deleted-copy-constructor error with no diagnostic.
- [nit] `src/backend/cpp/runtime.ts:112` — `"chrono"` is in `CPP_CONCURRENCY_HEADERS` but nothing in
  `CPP_CONCURRENCY_SOURCE` uses it; every std.sync module now includes it.
- [nit] `src/backend/rust/runtime.ts:1043-1052` — `setu_channel_recv` holds the `RefCell` borrow across
  the blocking `recv()`; a same-thread `c.close()` while a receive waits panics ("already borrowed").
  Stated in the shim comment, not in `RUST_CONCURRENCY_MAPPING`.
- [nit] `tests/backend/rust-threads.test.ts:389`, `tests/backend/cpp-threads.test.ts:418` — "same program
  runs on both" is asserted only for `01-counter.setu`; `03-channels.setu` is compiled but its output
  is never compared on either backend.
- [nit] The brief's "no plan page exists" is stale: `docs/setu-plan/07-engineering/workpackages/WP-5.1.4.md`
  exists and asks for the docs page of the changed behaviour to be updated, while the brief forbids
  editing `docs/setu-plan/**` (brief §7, open question 2 — still open, not a defect of the diff).

## Scope check

In brief: the files match brief §3 — `src/backend/{rust,cpp}/concurrency.ts` (new mapping tables and
emitter helpers), `{emit,runtime}.ts` (concurrency shim splice, header merge), the two acceptance
tests, `tests/fixtures/sync-threads/*`, one `CHANGELOG.md` line. No new dependency (`package.json`
unchanged), no commented-out code, no TODO/FIXME, no new E-code (E9102/E9104/E9302/E9305/E9306/E9313
are all pre-existing), no `docs/setu-plan/**` edit, no edit to `src/concurrency/check.ts`, and the
emitter stays deterministic (pure functions, sorted header merge; the determinism subtests pass).
Out of brief and untouched: the std.sync module itself (WP-5.1.1–5.1.3), the thread pool (WP-5.2.x),
atomics (WP-5.4.x), parallel matmul (WP-5.3.x), determinism (WP-5.5.x).

## Test evidence (lane run)

`npm ci --silent && npm run build` -> exit 0; `node --test dist/tests/backend/rust-threads.test.js
dist/tests/backend/cpp-threads.test.js` -> exit 0, `# tests 40 / # pass 38 / # fail 0 / # skipped 2`
(the two compile-and-run subtests skip with the printed reason `no rustc on PATH` / `no g++ on PATH`
— neither toolchain is installed here, so nothing is passed silently). Both blockers come from
reading the emitted text, not from a failing test: no test covers capacity 0 or `runtime: "none"`.

## Verifier block (quoted)

```
WP-5.1.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/backend/rust-threads.test.ts + tests/backend/cpp-threads.test.ts
          at base 2c223706 (worktree, the two test files + tests/fixtures/sync-threads
          copied from 978cb8a0) -> fail (as expected):
          tsc exit 2 — `tests/backend/rust-threads.test.ts(99,8): error TS2307: Cannot find
          module '../../src/backend/rust/concurrency.js'`,
          `TS2305: Module '"../../src/backend/rust/runtime.js"' has no exported member
          'RUST_CONCURRENCY_SOURCE'` (and the same two errors on the C++ side);
          node --test exit 1 — `# tests 2 / # pass 0 / # fail 2`
  after:  same two files at head e6f43c75 -> exit 0,
          `# tests 40 / # pass 38 / # fail 0 / # skipped 2` (the two compile-and-run
          subtests skip: no rustc / g++ on PATH — never passed silently)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-5.1.4.md`, verified 2027-01-01 round 027.)

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the roadmap, the verify record and the files at
`ai/phase-4-5` @ 57816bc9, returned **BLOCK** with the same two blockers (C++ `Channel::send`
capacity-0 deadlock at `src/backend/cpp/runtime.ts:461`, and the `runtime: "none"` path at
`src/backend/rust/runtime.ts:1075` / `src/backend/cpp/runtime.ts:120`), plus the nits folded in above.
Its test evidence matched the lane run: `node --test dist/tests/backend/` -> exit 0,
`# tests 575 / # pass 567 / # fail 0 / # skipped 8`; it could not compile the emitted Rust or C++
(no rustc, no g++). Both blockers were re-checked by the lane against the emitted text at head
d7fa210d before this verdict.
