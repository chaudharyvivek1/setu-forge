# review — round 033

Lane: review (`ops/lanes/review.md`). Branch: `ai/phase-4-5` @ 920d1c22. Reviewed WP-4.5.3
(99ee0b31), WP-5.2.1 (16d5caea) and WP-5.3.1 (4150adf2), each with a second reviewer pass
(high-risk tier: `4.5 buffer views and lifetimes = high`, `5.2 thread pool = high`,
`5.3 parallel matmul = high`).

- **WP-4.5.3** — BLOCK — 1 blocker (4 nits) → `needs-fix`
- **WP-5.2.1** — BLOCK — 1 blocker (8 nits) → `needs-fix`
- **WP-5.3.1** — SHIP — 0 blockers (5 nits) → `reviewed`

Blockers:

- `src/typecheck/check.ts:1308` (via `isFieldRead` :1286, `fieldReadType` :1291, escape rule
  :1925) — `fieldReadType` never inspects the field's type, so a data field whose type is itself
  a `buffer[…]`/`buffer_view[…]` is a read-only use: `fn k(w: buffer[float]) -> buffer[float] {
  w.data }` + `k(v)` is accepted with 0 diagnostics and returns an owned buffer off the borrowed
  view. Same laundering class as the round-028 blockers (method value, lambda capture), both of
  which are closed at head. Fix: return `null` from `fieldReadType` when the field's type can
  carry a borrow; one negative test in `tests/stdlib/memory/kernel-view.test.ts`.
- `src/stdlib/sync/pool.ts:359` with `:308–316`, `:402`, `:420` — the round-028 dead-worker
  blocker is only half closed. The in-flight task now wakes at once (23 ms, `join-failed: the
  worker exited with code 3`), but a job queued behind the dead worker on the same slot still
  sits out the whole timeout: `a.join(400)` 28 ms, `b.join(400)` 400 ms with "the task did not
  finish within 400 ms" (30 s at the default timeout). `failSlot` runs only on an event-loop
  turn the blocked caller cannot take, and `#drain` at :359 sets `slot.alive` but neither
  `slot.failure` nor the done words in `slot.inflight`. Fix: treat a `dead` reply in `#drain` as
  a slot failure that raises every in-flight done word, and wait in short slices so a queued
  join can see it; extend the dead-worker test to two queued tasks.

Records: `ops/reviews/WP-4.5.3.md`, `ops/reviews/WP-5.2.1.md`, `ops/reviews/WP-5.3.1.md`.
