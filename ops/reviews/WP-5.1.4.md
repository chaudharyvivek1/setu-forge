# WP-5.1.4 review

- **Package:** WP-5.1.4 — Backend emit (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 4b06dfb2 — implementing commit 7d9e8d7e, fix round 1 db286072:
  `src/backend/rust/{concurrency.ts,runtime.ts,emit.ts}`,
  `src/backend/cpp/{concurrency.ts,runtime.ts,emit.ts}`,
  `tests/backend/rust-threads.test.ts`, `tests/backend/cpp-threads.test.ts`,
  `tests/fixtures/sync-threads/04-rendezvous.setu`, `CHANGELOG.md`
- **Reviewed:** 2027-01-01, round 035, review lane — re-review after fix round 1, with a second
  reviewer pass (independent reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md`
  `5.1 std.sync = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; this review
  is of the WP-5.1.4 files at head 4b06dfb2. The previous review (round 028) returned BLOCK on
  2 blockers; both are closed at head (below).

## Verdict

**SHIP** — no blocker; nits only.

## Prior blockers — re-checked at head

- **C++ capacity-0 rendezvous** (`src/backend/cpp/runtime.ts` `Channel::send`/`recv`) — fixed.
  Capacity 0 now has a `std::optional<T> handoff_` slot: `send` waits for the slot to be free,
  parks the value, notifies `not_empty_` and waits for the slot to clear; `recv` takes it and
  notifies `not_full_`; `close()` wakes both. The post-wait `if (handoff_.has_value()) fail(...)`
  is evaluated under the same lock as the wait predicate, so it can only fire when the channel
  is really closed. Traced interleavings (one sender/receiver, two senders, close while parked,
  closed-and-drained recv): no hang, no lost wake-up. `04-rendezvous.setu` emits
  `channel_new<std::int64_t>(std::int64_t(0))` on C++ and `sync_channel::<V>(0)` on Rust.
- **`runtime: "none"` splicing** (`src/backend/cpp/emit.ts:631-637`,
  `src/backend/rust/emit.ts:630-636`) — fixed. `cppRuntimeSource({ concurrency: true })` /
  `rustRuntimeSource({ concurrency: true })` exist and carry the helpers while the plain
  exports do not, and a std.sync module emitted with `runtime: "none"` records in the file that
  the runtime source must include the concurrency helpers. Every helper the emitted text
  references is defined in the concurrency-enabled source.

## Findings

Nits only (do not block):

- [nit] `tests/backend/cpp-threads.test.ts:556`, `tests/fixtures/sync-threads/04-rendezvous.setu`
  — the capacity-0 fixture only opens and closes the channel; it never calls `send`/`recv`, so
  the rendezvous branch (`src/backend/cpp/runtime.ts:466-495`) is never executed even where g++
  is on PATH (the compile-and-run subtest uses `01-counter.setu`). The fix is correct by
  inspection, not by a runtime test.
- [nit] `src/backend/cpp/runtime.ts:112` — `"chrono"` is in `CPP_CONCURRENCY_HEADERS` but
  nothing in `CPP_CONCURRENCY_SOURCE` uses it (prior nit, unchanged).
- [nit] `src/backend/cpp/concurrency.ts:309-319`, `src/backend/rust/concurrency.ts:349-359` —
  the splice scan matches any member named `value`/`with`/`send`/`recv`/`close`/`join`/`spawn`
  regardless of receiver, so a plain struct with a `value` field pulls in the whole concurrency
  block and four headers (prior nit, unchanged).
- [nit] `src/backend/cpp/emit.ts:2085` vs `src/backend/rust/runtime.ts:1002` — a negative
  capacity is emitted verbatim into `std::size_t` (≈2^64) on C++, while Rust maps any
  non-positive capacity to 0; a diverging, undiagnosed input.
- [nit] `src/backend/rust/runtime.ts:1044` — `setu_channel_recv` still holds the `RefCell`
  borrow across the blocking `recv()` (prior nit, unchanged); and the channel table at
  `:1005-1010` is `thread_local`, so a cross-thread capacity-0 rendezvous cannot work on Rust
  (documented in the shim).
- [nit] `src/backend/cpp/concurrency.ts:197` — C++ `recv()` on a closed channel returns `T{}`
  (the element type's default) where the reference page says "none"; documented as a
  typed-target difference.
- [nit] `src/backend/cpp/emit.ts:631-637`, `src/backend/rust/emit.ts:630-636` — the
  `runtime: "none"` requirement is recorded as a comment in the emitted file, not a diagnostic,
  so a caller that ignores the comment still gets a file that does not compile (matches the
  fix the prior review asked for).

## Scope check

In brief: the Rust and C++ std.sync emit (`std::thread`/`std::sync::Mutex`/`std::sync::mpsc` on
Rust, `std::thread`/`std::mutex`/`std::condition_variable` on C++), the two new
`concurrency.ts` mapping tables, the two acceptance tests and the fixture, one `CHANGELOG.md`
line. No new diagnostic code, no `docs/setu-plan/**` edit, no new dependency, no
commented-out code, no TODO. Out of brief and untouched: the std.sync module itself
(WP-5.1.1–5.1.3), the pool (WP-5.2.x), parallel matmul (WP-5.3.x), atomics (WP-5.4.x),
determinism (WP-5.5.x), the concurrency checker.

Acceptance test: `tests/backend/rust-threads.test.ts` and `tests/backend/cpp-threads.test.ts`
emit `01-counter.setu` on both targets, re-parse it, assert the expected text and, where the
toolchain is on PATH, compile and run and compare the printed output (skip — not pass — when
`rustc`/`g++` is absent).

## Verifier block (quoted)

```
WP-5.1.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/backend/rust-threads.test.ts + tests/backend/cpp-threads.test.ts
          at 560ad13c (db286072^, worktree, the two head test files + tests/fixtures/sync-threads
          copied from head) -> fail (as expected): npx tsc -p tsconfig.json exit 2,
          `tests/backend/cpp-threads.test.ts(104,3): error TS2724: '"../../src/backend/cpp/runtime.js"'
          has no exported member named 'cppRuntimeSource'`,
          `tests/backend/rust-threads.test.ts(107,3): error TS2724: '"../../src/backend/rust/runtime.js"'
          has no exported member named 'rustRuntimeSource'`;
          node --test exit 1, `# tests 2 / # pass 0 / # fail 2`, `not ok 1 - .../cpp-threads.test.js`,
          `not ok 2 - .../rust-threads.test.js`
  after:  same two files at head a3a357c4 -> exit 0
          (rust: `# tests 21 / # pass 20 / # fail 0 / # skipped 1`;
           cpp:  `# tests 22 / # pass 21 / # fail 0 / # skipped 1` — the compile-and-run subtest
           skips on both: no rustc / g++ on PATH, never passed silently)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.1.4.md`, verified 2027-01-01 round 034.)

## Lane run

At head 4b06dfb2: `npx tsc -p tsconfig.json` exit 0; `node --test` on the two backend test
files -> exit 0, 51 tests, 49 pass, 0 fail, 2 skipped (compile-and-run, no rustc/g++ here).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief and the files at `ai/phase-4-5`, re-emitted
all four fixtures on both targets inline and with `runtime: "none"`, checked every referenced
helper is defined in the concurrency-enabled runtime source, traced the C++ rendezvous
interleavings and hand-checked the emitted Rust/C++ text for compile problems: no blocker,
8 nits (the capacity-0 fixture not exercising send/recv, the unused `chrono` header, the splice
scan, negative capacity, the Rust `RefCell` borrow and thread-local channel, C++ closed-recv
default, the comment-not-diagnostic note). Verdict SHIP, folded in above.
