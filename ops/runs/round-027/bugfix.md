# bug-fix — round 027

Lane: bug-fix (`ops/lanes/bugfix.md`). Branch: `ai/phase-4-5`. Ledger of record: `ops/ledger.json`
on that branch.

## WP-5.1.1 — Thread spawn and join (stdlib-sync, phase 5) — fix round 1

- **Input:** `ops/reviews/WP-5.1.1.md` — BLOCK, 1 blocker. `ops/verifies/WP-5.1.1.md` — verified.
- **Finding (blocker):** `src/stdlib/sync/thread.ts` — the `Worker` had no `'error'` and no
  `'exit'` listener, and only the synchronous constructor throw was caught. A worker that failed
  outside the module's own promise chain (a throw in a timer, heap exhaustion) reached the caller
  process as an uncaught `'error'` event and killed it (exit 1) instead of returning a
  `join-failed` LockError Result; a body calling `process.exit(7)` blocked `join` for the whole
  timeout.
- **Fix:**
  - the worker body (`workerSource`) now installs `process.on("uncaughtException", …)`,
    `process.on("unhandledRejection", …)` and `process.on("exit", …)`, each reporting through
    `finish` — which is now guarded by a `reported` flag so a failure is reported once. The
    caller is blocked in `Atomics.wait`, so it cannot service the Worker's own `'error'`/`'exit'`
    events; the worker reports its own death instead, and the pending join wakes at once.
  - `spawn` still attaches `worker.on("error")` / `worker.on("exit")` right after the Worker is
    constructed: they record the failure and wake the flag, and — the part the blocker names —
    guarantee no uncaught `'error'` event can reach the caller process (e.g. `ERR_WORKER_OUT_OF_MEMORY`,
    which the worker cannot report itself).
  - `join` returns the recorded failure message when one exists, else the timeout message.
  - the module header's out-of-memory note is updated to the new behaviour.
- **Tests added** (`tests/stdlib/sync/thread.test.ts`, 2 → 4):
  - "thread join: a body that throws asynchronously joins with a LockError" — timer throw; join
    returns `join-failed` matching `/late boom/` in ~30 ms, process survives;
  - "thread join: a body that exits without returning joins with a LockError" — `process.exit(7)`;
    join returns `join-failed` matching `/exited with code 7/` in ~16 ms, not the timeout.
- **Probes at head:** the review's repro (`setTimeout(() => { throw new Error("late boom") }, 10)`
  + `join(30000)`) -> `join-failed` "late boom" in 36 ms, process exit 0 (was: timeout then exit 1);
  heap-exhausting body with `join(3000)` -> `join-failed` after the timeout, process exit 0 (no
  uncaught `'error'` crash); `process.exit(7)` body -> `join-failed` in 16 ms (was 1002 ms at
  `join(1000)`); a normal `spawn((a) => a + 1, 41)` still joins `ok` 42.
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (20 of 20 checks ok, 2456 tests /
  0 fail, byte-identical rebuild `7925eaca…66d02af`).
- **Verdict:** blocker fixed; the review's nits are untouched (not blocking). Ledger:
  `WP-5.1.1 -> implemented` (fix round 1).
