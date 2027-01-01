# bug-fix — round 028

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Ledger of record: `ops/ledger.json`
on that branch.

## WP-5.1.4 — Backend emit (stdlib-sync, phase 5) — fix round 1

- **Input:** `ops/reviews/WP-5.1.4.md` — BLOCK, 2 blockers. `ops/verifies/WP-5.1.4.md` — verified.
- **Finding 1 (blocker):** `src/backend/cpp/runtime.ts:461` — `Channel::send` waited on
  `closed_ || queue_.size() < capacity_`, which with `capacity_ == 0` can never become true: the
  first send blocks forever (until `close()`, then it fails). The emitter writes `std::size_t(0)`
  when the source omits the capacity, and the Rust side maps the same form to
  `sync_channel::<V>(0)`, a real rendezvous channel — so the same Setu program hung on C++ and
  completed on Rust.
- **Fix 1:**
  - `CPP_CONCURRENCY_SOURCE` (`src/backend/cpp/runtime.ts`): capacity 0 is now the unbuffered
    rendezvous channel. A new `mutable std::optional<T> handoff_` slot carries the value; `send`
    waits for the slot to be free, parks the value there, then waits until a receiver takes it;
    `recv` waits for a parked value, takes it and wakes the senders. `notify_all` on the slot
    because every sender parked on it must re-check. The buffered branch (`capacity_ > 0`) is
    unchanged. A close while a value is parked still fails the send, as before.
  - new fixture `tests/fixtures/sync-threads/04-rendezvous.setu` — `channel[int](capacity: 0)`,
    opened and closed (it never sends, so a single-threaded run terminates). It is added to
    `FIXTURE_NAMES`, `EXPECTED_TEXT` and `EXPECTED_CODES` of both `tests/backend/cpp-threads.test.ts`
    and `tests/backend/rust-threads.test.ts` (the C++ test asserts the emitted
    `setu_rt::channel_new<std::int64_t>(std::int64_t(0))` and the shim's rendezvous branch; the Rust
    test asserts `setu_channel_new(&V::Int(0))`).
- **Finding 2 (blocker):** `src/backend/rust/runtime.ts:1075` + `src/backend/rust/emit.ts:620-623`
  and `src/backend/cpp/runtime.ts:120` + `src/backend/cpp/emit.ts:621-628` — the concurrency block
  was spliced only on the `runtime: "inline"` path; the exported runtime source a
  `runtime: "none"` caller compiles (`RUST_RUNTIME_SOURCE` / `CPP_RUNTIME_SOURCE`) does not define
  the helpers such a module calls.
- **Fix 2:**
  - new exports `rustRuntimeSource(options)` (`src/backend/rust/runtime.ts`) and
    `cppRuntimeSource(options)` (`src/backend/cpp/runtime.ts`): the runtime source as one text,
    with `{ concurrency: true }` the std.sync helpers appended — the text a `runtime: "none"`
    caller compiles. `RUST_RUNTIME_SOURCE` / `CPP_RUNTIME_SOURCE` are unchanged.
  - the `runtime: "none"` path of both emitters now records the requirement in the emitted file
    when the module uses a std.sync construct (a comment naming `rustRuntimeSource({ concurrency:
    true })` / `cppRuntimeSource({ concurrency: true })`); a module that uses none emits exactly
    the text it emitted before.
  - new subtest in each of `tests/backend/rust-threads.test.ts` and
    `tests/backend/cpp-threads.test.ts`: a std.sync fixture emitted with `{ runtime: "none" }`
    carries the note, the named source defines the helpers and the plain one does not, and a
    plain module gets no note.
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok, 2515 tests /
  2507 pass / 8 skipped / 0 fail, byte-identical rebuild
  `56c57ae1f890d08749bb1699ee40c28b1786ca6564c4bd196c5301d1d782bff9`), run on the branch head
  rebased onto the force-updated `ai/phase-4-5` (`0aea0dbb`, round 029).
- **Verdict:** both blockers fixed; the review's nits are untouched (not blocking). Ledger:
  `WP-5.1.4 -> implemented` (fix round 1).
