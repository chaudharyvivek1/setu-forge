# implement — round 024

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 5` returned WP-5.1.3
(Channels), WP-5.1.4, WP-5.2.1, WP-5.2.2, WP-5.2.3. WP-5.1.3 is in the high-risk tier (5.1), so
one package per run: WP-5.1.3 is this run's package only; WP-5.1.4 and the rest are left for the
next runs.

origin/ai/phase-4-5 moved twice while this run was in flight (round-024 ops report `5868556d`,
round-024 review `ee104c48`, round-024 bugfix `b23a9856`). The commit was rebased onto
`b23a9856` and the gate re-run on the rebased head before the push.

## WP-5.1.3 — Channels

- status: `briefed` -> `in-progress` -> `implemented` (cycle 24)
- commit: `042648a5` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in the
  `chore(ledger)` commit that follows it
- files: `src/stdlib/sync/channel.ts` (new, 401 lines), `tests/stdlib/sync/channel.test.ts` (new, 303 lines, 3 tests),
  `CHANGELOG.md` (one line). No other file touched, no dependency added,
  `docs/setu-plan/**` untouched.
- test: `tests/stdlib/sync/channel.test.ts` —
  - "channels: producer and consumer pass 1000 items" (the acceptance test; capacity 4, a
    producer worker and a consumer worker on one SharedArrayBuffer: 1000 items, each exactly
    once, in order 0..999),
  - "channels: a send on a full channel blocks until a recv frees a slot" (capacity 1, a worker's
    send does not return while the buffer is full; the main thread's recv frees a slot and the
    send completes; FIFO: 100 then 200),
  - "channels: recv on a closed channel returns none and a send on a closed channel is a
    LockError Result" (recv drains the buffer then none; send after close is err kind `closed`,
    code ELOCK, never a throw; close is idempotent; capacity 0 / -1 / 1.5 / NaN and a foreign
    buffer are `invalid` LockError Results).
- failing-first evidence: with the test in and `src/stdlib/sync/channel.ts` absent, `npm run
  typecheck` gave `tests/stdlib/sync/channel.test.ts(44,34): error TS2307: Cannot find module
  '../../../src/stdlib/sync/channel.js'`; after the module the file is 3 of 3 pass
  (`node --test dist/tests/stdlib/sync/channel.test.js`), re-run three times, stable.
- what it is: `channel(capacity)` returns a `Channel` — `tx` (`send(v)`, `close()`), `rx`
  (`recv()`), `buffer`, `capacity`, `closed`. The state is one `SharedArrayBuffer`: a header
  (short lock word, head, tail, count, closed flag, capacity, version word) in front of a ring of
  `capacity` int32 slots, all touched with `Atomics` in the default (seq-cst) order.
  `Channel.fromShared(buffer)` re-attaches the same channel in another thread, the way `spawn`
  carries a shared buffer to a worker. A send blocks while the buffer is full and a recv blocks
  while the channel is open and empty — both by `Atomics.wait` on the version word in 50 ms
  slices, woken on every state change (send, recv, close); the internal lock is never held
  across a wait. FIFO per channel; not fair between blocked senders (notify wakes them all, they
  race the internal lock) — documented in the module, per sync.md "every primitive documents its
  fairness and memory order".
- brief open questions, resolved in the module header (no plan page exists, so the resolution is
  a documented choice, not an invented spec):
  - close API: `tx.close()` (Go's `close` is the sender's act) plus `channel.close()` as a
    synonym; `rx` has a `closed` getter and no close. channels.md names no function.
  - capacity 0 (unbuffered rendezvous): refused as an `invalid` LockError Result — the package is
    "a bounded channel", so capacity must be an integer in 1..1 000 000.
  - delivery order: FIFO per channel, stated in the header.
  - values: a slot is an int32 word (channels.md "JS: a queue helper"), so a non-int32 value is
    an `invalid` LockError Result; typed channels over other types are the compiler's lowering.
- not touched (out of scope per the brief): `src/sir/instructions.ts` channel instructions and
  their lowering, `src/concurrency/check.ts` (E6008/E6009, WP-069), `src/async/**`, backend emit
  (WP-5.1.4), atomics (WP-5.4.x), pool (WP-5.2.x), any plan document.
