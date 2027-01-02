# Manual fix — WP-4.5.3 and WP-5.2.1 (2027-01-02)

The two packages left `blocked` after three fix rounds in the phase 4-5 schedule. The lane crons
were paused and both were fixed by hand on `main`.

## WP-4.5.3 — Pass to a kernel (blocker, round 033)

**Finding.** `src/typecheck/check.ts` `fieldReadType` returned the field's type without looking at
it, so a data field whose type can carry a borrow (`buffer[float]`, `buffer_view[float]`, `string`,
`bytes`, a list, a `fn`) was classified as a read-only use: `fn k(w: buffer[float]) -> buffer[float]
{ w.data }` with `k(v)` was accepted with 0 diagnostics and the borrow left the call.

**Fix.** `isScalarFieldType` (next to `MEMORY_ORDER` in `check.ts`): only `int`, `float`, `bool`,
`unit` (and `never`) are plain value fields. `fieldReadType` now returns `null` for any other
field type, so the read counts as an escape and the call is E4004 with the existing wording.

**Test.** `tests/stdlib/memory/kernel-view.test.ts` — two new negative cases: a `buffer[float]`
field (`w.data`) and a `string` field (`w.name`), both E4004. Fails before (2 of 3 pass), passes
after (3 of 3).

## WP-5.2.1 — Pool (blocker, round 037)

**Finding.** The worker's `fail` handler (on `uncaughtException` / `unhandledRejection`) took the
job from the module-level `current`, so a detached rejection left behind by a finished task A
failed the next task B on the same worker and B's value was lost.

**Fix.** The task body now runs inside `AsyncLocalStorage.run(job, ...)`, and `fail` reports the
job from that store — the task the error actually came from — never `current`. A job that already
reported its own result is `settled` and is left alone, so a stray rejection from a finished task
changes nothing.

**Test.** `tests/stdlib/sync/pool.test.ts` — "a stray rejection from a finished task does not fail
the next task": one worker, task A returns and leaves a rejection at 50 ms, task B (300 ms) must
still return "B-done", and the worker must take task C. Fails before (7 of 8), passes after (8 of 8).

## Gate

`bash tools/verify.sh` → VERIFY PASSED after both fixes. Ledger: both packages `merged`.
