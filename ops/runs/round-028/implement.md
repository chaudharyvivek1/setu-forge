# implement — round 028

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.2.1 (Pool) and
WP-5.2.2 (Work-stealing queue). Both are in the high-risk tier (5.2), so one package per run:
WP-5.2.1 is this run's package only; WP-5.2.2 and the rest are left for the next runs.

origin/ai/phase-4-5 was force-updated twice while this run was in flight (to `c56f3d39`, then to
`02c1ef17`); the commit was replayed onto `02c1ef17` (the old base was no longer an ancestor, so
it was a cherry-pick, not a rebase) and pushed as `7b014580`.

## WP-5.2.1 — Pool (stdlib-sync)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 28)
- commit: `7b014580` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in the
  `chore(ledger)` commit that follows it
- files changed:
  - `src/stdlib/sync/pool.ts` (new) — `Pool.new(size)` -> `Result<Pool, LockError>`, a fixed
    number of `node:worker_threads` workers (js.md "threads | worker threads") started once and
    kept alive between submits; `pool.submit(fn, arg?)` -> `Result<Job, LockError>` sends the
    closure's source and its argument by value (structured clone, a `SharedArrayBuffer` is
    shared) to the live worker with the fewest unfinished tasks, round-robin on a tie; the job's
    `join(timeoutMs?)` -> `Result<R, LockError>` waits on the job's own done flag
    (`Atomics.wait`, sequentially consistent) and reads the reply with `receiveMessageOnPort`;
    `pool.shutdown()` sends each worker a shutdown message, waits for its exit flag, then
    terminates it and closes its port (idempotent); `pool.size`, `pool.workersAlive`,
    `pool.closed`. LockError kinds: `shutdown`, `invalid`, `spawn-failed`, `join-failed`,
    `already-joined` — a shut-down pool, a bad size, a closure that is not self-contained, an
    argument that will not clone, a task that throws and a timed-out join are err Results, never
    a throw. The worker body reports a throw outside its promise chain (uncaughtException /
    unhandledRejection) as a `join-failed` reply instead of leaving the caller blocked; a worker
    is `unref`ed so an idle pool does not hold the process up. Built on the same platform thread
    WP-5.1.1's `thread.ts` (which has landed) uses; it does not import `thread.ts` — a pool needs
    its own long-lived worker protocol (one worker, many jobs).
  - `tests/stdlib/sync/pool.test.ts` (new) — the acceptance test and the error paths
  - `CHANGELOG.md` — one line. No dependency added, no new E-code, `docs/setu-plan/**` untouched.
- test:
  - "pool: tasks run and complete" — the acceptance test: `Pool.new(4)`, 100 tasks each writing
    their own index into their own slot of a shared `Int32Array` and bumping their own run
    counter, every `join` ok with its task's index, every slot holding its own index, every task
    run exactly once, 4 distinct worker `threadId`s seen and `workersAlive` 4, then `shutdown()`
    ok with `workersAlive` 0 and a submit after it a `shutdown` LockError Result (never a throw)
  - "pool: a task that throws joins with a LockError" — `join-failed`, the message carries the
    throw, and the worker survives for the next task
  - "pool: submit on a shut-down pool is a LockError Result" — the error path alone, shutdown
    idempotent, nothing runs
  - "pool: Pool.new refuses a size that is not a positive integer" — 0, -1, 1.5, NaN are
    `invalid` LockError Results
- failing-first evidence: with the test file in and the module absent, `tsc -p tsconfig.json
  --noEmit` at base reported `tests/stdlib/sync/pool.test.ts(36,22): error TS2307: Cannot find
  module '../../../src/stdlib/sync/pool.js'` (and the TS18046 'pool' is of type 'unknown'
  follow-ons). After the module: `node --test dist/tests/stdlib/sync/pool.test.js` -> 4 tests,
  4 pass, 0 fail, 0 skipped, ~0.3 s.
- gate: `bash tools/verify.sh` -> exit 0, VERIFY PASSED (typecheck, build, 2508 tests / 2500 pass
  / 0 fail / 8 skipped, the docs and registry checks, the byte-identical rebuild) — green on the
  rebased tree at `2f7d806b`, whose src/tests/CHANGELOG content is identical to `7b014580`, and
  re-run on the final head after the ledger commit.

### Limits a reviewer should know

- No plan page exists for this package and `03-stdlib/sync.md`'s Key API does not name a pool;
  the brief's seed ("A pool with a fixed size and a submit call") is the spec. The brief's open
  questions were answered by choice, not invented spec: `submit` returns a `Job` handle with
  `join()` (the `Thread.join` shape of WP-5.1.1), `Pool.new` requires an explicit positive size
  (the physical-core default is WP-5.2.3), and dispatch is fewest-unfinished-tasks round-robin —
  there is no stealing between workers (WP-5.2.2).
- A submit never blocks the caller: an unfinished task waits in its worker's queue; the pool is
  fixed-size and never grows.
- `shutdown()` stops the workers even with a task in flight: such a task's `join` is a
  `join-failed` err Result ("the pool was shut down before this task finished"). A worker that
  dies is marked not alive and skipped by the dispatcher; its pending jobs join `join-failed`.
- A target with "| threads | no |" (lua.md, php.md) is a backend-shim question: no diagnostic
  code was added here.
