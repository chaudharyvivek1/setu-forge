# implement — round 021

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` (on `ai/phase-4-5`, after
`git fetch origin && git checkout ai/phase-4-5 && git pull`) returned WP-5.1.1 (thread spawn and
join, branch 5.1, risk high) first. WP-5.1.1 is high-risk, so a run takes one package only:
WP-5.1.1 is this run's package, and the next briefed package (WP-5.1.2) is left for the next run.

Note: origin/ai/phase-4-5 moved twice while this run was in flight (the round-021 review/bugfix
work: `90c4f4d0`, then `c8c696fa`). The run's commit was rebased onto `c8c696fa` and the gate
re-run on the rebased head before the push.

## WP-5.1.1 — Thread spawn and join

- status: `briefed` -> `in-progress` -> `implemented` (cycle 21)
- commit: `cac0a470` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in
  the `chore(ledger)` commit that follows it
- files: `src/stdlib/sync/thread.ts` (new, 205 lines: the thread handle), `tests/stdlib/sync/thread.test.ts`
  (new, 2 tests), `CHANGELOG.md` (one line). No other file touched; no dependency added;
  `docs/setu-plan/**` untouched.
- test: `tests/stdlib/sync/thread.test.ts` — "thread spawn and join: two threads run and join"
  (the acceptance test) and "thread join: a body that throws joins with a LockError"
- failing-first evidence: before `src/stdlib/sync/thread.ts` existed, `npm run typecheck` gave
  8 errors, `tests/stdlib/sync/thread.test.ts(31,23): error TS2307: Cannot find module
  '../../../src/stdlib/sync/thread.js'`; after the change the file is 2 of 2 pass
  (`node --test dist/tests/stdlib/sync/thread.test.js`).
- what it is: std.sync's thread over the JS backend's platform thread — `node:worker_threads`
  (04-backends/js.md "worker threads"). `spawn(fn, arg)` returns `Result<Thread, LockError>`; the
  handle carries `id`, `joined` and `join(timeoutMs?)`, which returns `Result<value, LockError>`.
  The closure goes to the worker as source and takes its argument by value (spawn.md Rules:
  "capture by value is required"); a `SharedArrayBuffer` in the argument is shared, not copied.
  Error values (error type LockError, sync.md): `already-joined` (a second join), `join-failed`
  (the body threw, the value would not clone, or the thread did not report in time),
  `spawn-failed` (the platform refused a thread), `invalid` (not a function, or a closure that is
  not self-contained). Nothing throws — every failure is an err Result.
- memory order / fairness (sync.md Notes): spawn and join are happens-before edges — the worker
  stores the done flag with `Atomics.store` and notifies, the caller waits on it with
  `Atomics.wait`, sequentially consistent; the scheduler's fairness is the OS's.
- worker isolates are bounded (`resourceLimits`: 256 MB old generation, 32 MB young, 16 MB code
  range) so that two threads fit one process's address space. The sandbox's 1.5 GB `ulimit -v`
  made two default-size worker isolates abort with "Fatal process OOM in Failed to reserve
  virtual memory for CodeRange" under `node --test`; with the bounds both run and the acceptance
  test passes. This is recorded as a limit in the module's header comment.
- the acceptance test: one 32-bit atomic counter in a `SharedArrayBuffer`; two threads each
  `Atomics.add(counter, 0, 1)` and return their own value (11 and 22); both spawns are ok, both
  joins are ok with those values, the counter reads 2 (so both ran), `joined` is true, and a
  second join is an err Result with `kind: "already-joined"`, `code: "ELOCK"` — asserted inside
  `assert.doesNotThrow`. The second test is the negative control: a body that throws joins with
  `kind: "join-failed"` and the error's message, not a throw.
- brief open questions recorded, not answered: no plan page exists for this package and
  sync.md's Key API names no thread spawn/join (the seed's "spawn(fn) returns a handle with join"
  is the spec used); `join()` returns the closure's value in a Result (the brief left this
  open); the language `spawn`/Task[T] lowering is out of scope and untouched; the
  no-threads backends (lua.md, php.md) are a backend-shim question and are not handled here.
- gate: `bash tools/verify.sh` exit 0 on the branch head `cac0a470` — 20/20 checks, 2453 tests,
  2447 pass, 0 fail, 6 skipped, byte-identical rebuild
  (`d3a41ee7533ff94052f861172983017624751780311f0e62c88b8e08fa82bbd6`).
