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

---

## WP-5.2.2 — Work-stealing queue (stdlib-sync) — second implement run of round 028

Lane: implement (`ops/lanes/implement.md`), branch `ai/phase-4-5` (shared, no per-package
branch). Scope: phases 4-5. `python3 tools/ledger.py next --status briefed,in-progress --limit 2`
returned WP-5.2.2 and WP-5.2.3; both are in the high-risk tier (5.2), so one package per run:
WP-5.2.2 only. The brief's proposed split (a) deque alone / (b) wiring into the pool was not
taken: the brief's files-to-touch list is `deque.ts`, its test and CHANGELOG only, and the pool
is out of scope, so the whole package is the deque plus its own 4-worker acceptance test.

- status: `briefed` -> `in-progress` -> `implemented` (cycle 28)
- commit: `4a683d43` on `ai/phase-4-5` (deque, test, CHANGELOG), pushed; the ledger and this
  report in the `chore(ledger)` commit that follows it
- files changed:
  - `src/stdlib/sync/deque.ts` (new) — `WorkStealingDeque`: a per-thread deque of int32 task ids
    in a `SharedArrayBuffer` of `(4 + capacity) * 4` bytes (word 0 head, 1 tail, 2 lock,
    3 capacity, then a power-of-two ring; head/tail are monotonic so empty and full cannot be
    confused). `WorkStealingDeque.new(capacity?)` -> `Result<WorkStealingDeque, LockError>`
    (default `DEFAULT_DEQUE_CAPACITY` 1024), `WorkStealingDeque.fromShared(buffer)` re-attaches
    the same deque in another thread, `push(value)` at the owner's end (tail), `pop()` at the
    owner's end (LIFO), `steal()` at the far end (head, FIFO) — the call a thief makes on
    another worker's handle — plus `length`, `empty`, `capacity`, `buffer`. A pop or a steal
    from an empty deque is an ok Result holding `undefined`, not an error (brief, Diagnostics);
    a push on a full deque is a `full` LockError Result and leaves the deque unchanged; a
    capacity that is not a positive power of two, a buffer that is not a deque and a value that
    is not an int32 are `invalid` LockError Results — nothing throws. Fairness and memory order
    are documented in the header: every operation takes the deque's one lock word with
    `Atomics.compareExchange` and `Atomics.wait` when contended, releases with
    `Atomics.store`/`Atomics.notify`, all sequentially consistent; stealing is mutex-protected,
    not lock-free; the owner is given no priority and no starvation bound is promised.
  - `tests/stdlib/sync/deque.test.ts` (new) — the acceptance test and the error paths
  - `CHANGELOG.md` — one line. No dependency added, no new E-code, `docs/setu-plan/**` untouched.
- test:
  - "work stealing: uneven tasks finish in balanced time" — the acceptance test (metric:
    Structures 1): four worker threads, worker 0's deque holds 1000 one-millisecond tasks and
    workers 1-3 one short task each; each worker pops its own deque, then steals round-robin
    from the others; `ran[i] === 1` for all 1003 tasks, `taken` 1003, the four counts sum to
    1003 and each is within a factor of 2 of the mean (250.75), worker 0 < 1000, and the run
    finishes faster than the serial 1000 ms
  - "deque: push and pop are the owner's end, steal is the other end" — LIFO pop, FIFO steal,
    empty pop/steal are ok Results holding `undefined`
  - "deque: a full deque and a bad capacity are LockError Results" — `full` on overflow with the
    length unchanged, `invalid` for capacity 0, -4, 3, 5, 1.5, NaN and for a non-int32 value
  - "deque: fromShared re-attaches the same deque in another thread" — the same buffer in a
    second handle sees the same items; a buffer that is not a deque is `invalid`
- failing-first evidence: with the test file in and the module absent, `tsc -p tsconfig.json
  --noEmit` reported `tests/stdlib/sync/deque.test.ts(41,35): error TS2307: Cannot find module
  '../../../src/stdlib/sync/deque.js'` (plus the TS18046/TS2339 follow-ons on the unknown
  `deque`). After the module: `node --test dist/tests/stdlib/sync/deque.test.js` -> 4 tests,
  4 pass, 0 fail, 0 skipped, ~0.45 s; run 21 times in a row, 21 green (the balance assertion is
  not flaky at factor 2).
- note: the first run of the worker test died with `Fatal process OOM in Failed to reserve
  virtual memory for CodeRange` — the sandbox's 1.6 GB memory limit; the test now passes the
  same `resourceLimits` (`codeRangeSizeMb: 16`, `maxOldGenerationSizeMb: 256`) that `pool.ts`
  gives its workers.
- gate: `bash tools/verify.sh` -> exit 0, VERIFY PASSED (typecheck, build, 2512 tests / 2504
  pass / 0 fail / 8 skipped, the docs and registry checks, the byte-identical rebuild).

### Limits a reviewer should know

- No plan page exists for this package and `03-stdlib/sync.md`'s Key API names no deque; the
  brief's seed ("A per-thread deque with stealing") is the spec. The brief's open questions were
  answered by choice, not invented spec: the deque is a `WorkStealingDeque` class over a
  `SharedArrayBuffer` (a structure, matching the "Structures 1" metric), stealing is
  mutex-protected rather than lock-free, the balance threshold is a factor (2) of the mean
  rather than a wall-clock bound, and the deque is not wired into `pool.ts` (out of scope —
  its public shape is unchanged).
- A target with "| threads | no |" (lua.md, php.md) is a backend-shim question: no diagnostic
  code was added here.
