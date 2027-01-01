# Brief — WP-5.1.3: Channels

**Package:** WP-5.1.3 · area stdlib-sync · phase 5 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.1.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md (branch 5.1 std.sync, risk high),
docs/setu-plan/03-stdlib/sync.md, docs/setu-plan/01-language/reference/channels.md,
docs/setu-plan/02-compiler/diagnostics/E6008.md and E6009.md,
docs/setu-plan/04-backends/{js,py,go,java}.md, and the seed below.

## 1. Goal
A bounded channel with send and recv.

Branch mission (seed): "The concurrency primitives the runtime needs, implemented over the platform threads of each backend."
Seed dependencies: none. Seed metric: Functions 2.

## 2. Spec quotes
- "Mutex, channel, atomic, once, barrier." — docs/setu-plan/03-stdlib/sync.md (Purpose / Key API)
- "| Error type | LockError |" and "channel send blocks when full." — sync.md (At a glance, Cost and effects)
- "Channels are typed, buffered or unbuffered queues with send and recv." — docs/setu-plan/01-language/reference/channels.md (Meaning); Syntax: `let (tx, rx) = channel[int](capacity: 16)` / `tx.send(1)` / `let v = rx.recv()`
- "send on a closed channel is an error; recv on a closed channel returns none." — channels.md (Rules)
- "Go: chan; Python: asyncio.Queue; JS: a queue helper; Java: BlockingQueue." — channels.md (Lowering to targets)
- "Every function that can fail returns Result, never a panic." — sync.md (Acceptance checks)
- "Producer and consumer pass 1000 items." — the package's acceptance line (seed)

## 3. Files to touch
- `src/stdlib/sync/channel.ts` — new file: `channel[T](capacity)` returning a sender and a
  receiver, `send(v)`, `recv()`, `close()`. Bounded: a send blocks when the buffer is full.
  `src/stdlib/sync/` may not exist yet — WP-5.1.1 (thread.ts) and WP-5.1.2 (mutex.ts) create it.
- `tests/stdlib/sync/channel.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Not the compiler channel instructions (`src/sir/instructions.ts` channel_new/channel_send/
channel_recv and their lowering), not `src/concurrency/check.ts` (WP-069), not `src/async/**`.

## 4. Acceptance test
`tests/stdlib/sync/channel.test.ts` — "channels: producer and consumer pass 1000 items": a
bounded channel with a small capacity; a producer thread sends items 0..999 and a consumer
thread receives them all; every item arrives exactly once, in order, and the count is 1000.
Also: a send on a full channel blocks until a recv frees a slot (channels.md, sync.md);
recv on a closed channel returns none; send on a closed channel is an error Result (LockError),
never a throw. Fails before (no module), passes after. Metric: Functions 2.

## 5. Diagnostics
None new at the compiler level. E6008 "Channel used after close" and E6009 "Channel type mismatch" (docs/setu-plan/02-compiler/diagnostics/) are compiler diagnostics owned by
`src/concurrency/check.ts`, not this package. At runtime a failure is the LockError error value returned as a Result (sync.md), never a panic.

## 6. Out of scope
spawn/join (WP-5.1.1), mutex (WP-5.1.2), backend emit (WP-5.1.4), `select` and actor
(channels.md Related; no package in this schedule), atomics (WP-5.4.x), the thread pool
(WP-5.2.x), parallel matmul (WP-5.3.x), the compiler-side channel instructions, any plan document.

## 7. Open questions
- No plan page exists for this package. Is the std.sync channel API the same as the language `channel[int](capacity: 16)` construct, or a runtime module underneath it?
- channels.md says "buffered or unbuffered" and the seed says "bounded": is capacity 0 (unbuffered, a rendezvous) allowed, and what does send do then?
- What is the close API — a method on the sender, on both halves, or a separate handle? channels.md names no function.
- Is delivery ordered per sender (FIFO) across senders? The plan does not state it.
- On a backend with no threads (lua.md, php.md) or "a queue helper" only (js.md), is the channel an in-process queue or an E8xxx refusal (channels.md Edge cases)?
- **Size:** 3 engineer-days, high risk — likely more than one cycle. Proposed split: (a) bounded send/recv and the 1000-item test, (b) close semantics and the E6008/E6009 alignment. Orchestrator decides.
