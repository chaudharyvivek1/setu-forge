# implement — round 023

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.1.2 (Mutex,
branch 5.1, risk high) and WP-5.1.3 (Channels). 5.1 is a high-risk tier, so one package per run:
WP-5.1.2 is this run's package; WP-5.1.3 is left for the next run.

origin/ai/phase-4-5 moved twice while this run was in flight (round-023 review `07b58ca1`, then
round-023 verify `2d42d777`). The commit was rebased onto `2d42d777` and the gate re-run on the
rebased head before the push.

## WP-5.1.2 — Mutex

- status: `briefed` -> `in-progress` -> `implemented` (cycle 23)
- commit: `d8e2c51d` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in the
  `chore(ledger)` commit that follows it
- files: `src/stdlib/sync/mutex.ts` (new, 262 lines), `tests/stdlib/sync/mutex.test.ts` (new,
  223 lines, 3 tests), `CHANGELOG.md` (one line). No other file touched, no dependency added,
  `docs/setu-plan/**` untouched.
- test: `tests/stdlib/sync/mutex.test.ts` — "mutex: the counter test is exact over 100k
  increments" (the acceptance test), "mutex with: returns the closure's value and releases the
  lock on a throw", "mutex lock/unlock: a bad unlock is a LockError Result, never a throw"
- failing-first evidence: with the test in and `src/stdlib/sync/mutex.ts` absent, `npm run
  typecheck` gave `tests/stdlib/sync/mutex.test.ts(43,23): error TS2307: Cannot find module
  '../../../src/stdlib/sync/mutex.js'`; after the module the file is 3 of 3 pass
  (`node --test dist/tests/stdlib/sync/mutex.test.js`). Mutation check: with the lock's
  compareExchange stubbed out the counter test fails at 94046 instead of 100000.
- what it is: `Mutex` guards one int32 in a `SharedArrayBuffer` (lock word at word 0, guarded
  value at word 1) — `Mutex.new(v)` makes one, `Mutex.fromShared(buffer)` re-attaches the same
  mutex in another thread (the buffer travels as `spawn`'s argument), `lock()`, `unlock()`,
  `with(fn)`, and the `value`, `held`, `buffer` getters. `with(fn)` takes the lock, runs
  `fn(value)`, stores the closure's return as the new guarded value and releases the lock even
  on a throw (mutex.md: `let v = m.with(|x| x + 1)`).
- LockError Results, never a throw (sync.md, error type LockError, code ELOCK): `not-held`
  (unlock of a lock this handle does not hold), `double-unlock`, `already-locked` (the mutex is
  not reentrant — mutex.md leaves it open, Python's threading.Lock is not), `closure-failed`
  (the `with` closure threw; the lock was released), `invalid` (a non-int32 initial value, a
  buffer that is not a SharedArrayBuffer of 8+ bytes, a `with` closure that is not a function or
  returns a non-int32).
- fairness and memory order (sync.md Notes): every operation on the lock word and the guard is
  an `Atomics` operation, default sequentially consistent, so lock/unlock is a happens-before
  edge; lock is one compareExchange when uncontended (sync.md "lock is O(1) uncontended") and
  `Atomics.wait`/`Atomics.notify` when contended; the lock is not fair — unlock wakes one waiter
  which races fresh lockers, the OS decides.
- the counter test: four worker threads (this test file started as a Worker on its own URL) each
  call `with(x => x + 1)` 25 000 times over one shared mutex; the counter is exactly 100000.
  The workers get the same `resourceLimits` `thread.ts` gives a spawned thread — without a code
  range four workers do not fit one address space ("Fatal process OOM in Failed to reserve
  virtual memory for CodeRange").
- gate: `bash tools/verify.sh` exit 0 on `d8e2c51d` (VERIFY PASSED).
- not touched: `src/concurrency/check.ts` (E6010), `src/atomic/**`, `src/backend/**`; WP-5.1.3
  channels, WP-5.1.4 backend emit, Once/Barrier, the thread pool are out of scope.
- open questions from the brief left as the brief states them: no plan page; the std.sync API is
  `lock`/`unlock`/`with` plus the `value`/`held`/`buffer` getters; reentrancy is no; the fairness
  value is "not fair, sequentially consistent"; lua/php/js "no threads" is a backend-shim
  question (WP-5.1.4), not this module's.
