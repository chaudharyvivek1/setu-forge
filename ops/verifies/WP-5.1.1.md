# WP-5.1.1 verify

- **Package:** WP-5.1.1 — Thread spawn and join (stdlib-sync, phase 5)
- **Branch:** `ai/phase-4-5` (shared branch; first verified at c07108df, re-verified at head e6f43c75)
- **Implementing commit:** 46d94ba7 (base 738feb29) — fix round 1
- **Verified:** 2027-01-01, round 027, verify lane

```
WP-5.1.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/sync/thread.test.ts -> fail (as expected) — at base 738feb29,
          4 tests: 2 pass, 2 fail (`# tests 4 / # pass 2 / # fail 2`), first failure
          `not ok 3 - thread join: a body that throws asynchronously joins with a
          LockError` — actual `join: the thread did not report within 10000 ms`,
          expected to match /late boom/
  after:  tests/stdlib/sync/thread.test.ts -> pass (exit 0, `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ c07108df

Exit 0, result line `VERIFY PASSED`, 20 of 20 checks ok, 0 `GATE FAILED` lines: node >= 20
(v20.20.2); registry in sync with the plan docs; docs/setu-plan internally consistent; docs
outside the plan consistent; docs site links; public site; HEAD authored as the owner (Vivek
Chaudhary <vivekchaudhary.b@gmail.com>); ledger valid (190 entries, 0 missing, 0 invalid
status); tsc --noEmit; tsc build; node --test (2462 tests, 2456 pass, 6 skipped, 0 fail, 0
cancelled); fleet owner check; fleet metrics; diagnostic style + the three catalogue sync
checks; real-program token benchmark; determinism — byte-identical rebuild
7925eacaffc5ee419807a9648ab40564a6282f3bbd5c2de581b34157566d02af.

The gate's `node --test` run includes the acceptance test:
`ok 1717 - thread spawn and join: two threads run and join`,
`ok 1718 - thread join: a body that throws joins with a LockError`,
`ok 1719 - thread join: a body that throws asynchronously joins with a LockError`,
`ok 1720 - thread join: a body that exits without returning joins with a LockError`.

## Before / after evidence (fix round 1)

- **Before:** detached worktree at base 738feb29 (46d94ba7^) with
  `tests/stdlib/sync/thread.test.ts` copied from 46d94ba7 (the two new tests: "throws
  asynchronously", "exits without returning"). `npx tsc -p tsconfig.json` -> exit 0 (the test
  compiles against the old thread module). `node --test
  dist/tests/stdlib/sync/thread.test.js` -> exit 1, `# tests 4 / # pass 2 / # fail 2`:
  - `not ok 3 - thread join: a body that throws asynchronously joins with a LockError` —
    AssertionError, actual `'join: the thread did not report within 10000 ms'`, expected to
    match `/late boom/` (duration 10044 ms);
  - `not ok 4 - thread join: a body that exits without returning joins with a LockError` —
    AssertionError, actual `'join: the thread did not report within 10000 ms'`, expected to
    match `/exited with code 7/` (duration 10038 ms).
  Both new tests are red at the base.
- **After:** on ai/phase-4-5 @ c07108df, `node --test dist/tests/stdlib/sync/thread.test.js`
  -> exit 0, `# tests 4 / # pass 4 / # fail 0`:
  - `thread spawn and join: two threads run and join` — two `spawn(...)` threads each
    `Atomics.add` a shared `Int32Array` over a `SharedArrayBuffer` and return 11 and 22; both
    joins are ok with their values, the counter reads 2, `joined` is true, and a second join
    is an err Result (`kind: "already-joined"`, `code: "ELOCK"`) with no throw;
  - `thread join: a body that throws joins with a LockError` — a throwing body joins with
    `kind: "join-failed"`, `code: "ELOCK"`, message matching `boom in the worker`, no throw;
  - `thread join: a body that throws asynchronously joins with a LockError` — a timer throw in
    the body joins `join-failed` matching `/late boom/` in ~30 ms and the caller process
    survives;
  - `thread join: a body that exits without returning joins with a LockError` —
    `process.exit(7)` in the body joins `join-failed` matching `/exited with code 7/` in
    ~16 ms, not the timeout.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- 46d94ba7 (fix round 1) touches `src/stdlib/sync/thread.ts` (the worker body reports its own
  death through `uncaughtException` / `unhandledRejection` / `exit` into `finish`, guarded by
  a `reported` flag; `spawn` keeps `worker.on("error")` / `worker.on("exit")` listeners so no
  uncaught `'error'` reaches the caller; `join` returns the recorded failure message else the
  timeout message), `tests/stdlib/sync/thread.test.ts` (2 → 4 tests) and the round-027 ops
  records. No `docs/setu-plan/**` edit, no new diagnostic code (a failed join is a LockError
  Result, code `ELOCK`), no new dependency, and it does not touch
  `src/concurrency/check.ts`.
- The brief's open questions stand and are recorded, not answered: no plan page exists for
  this package; `join()` returns `Result<value, LockError>`; the thread is a Node worker
  thread, not the language `spawn`/Task[T] lowering; the no-threads backends (lua.md, php.md)
  are a backend-shim question left to the backend lanes.
- Out of scope, untouched: Mutex (WP-5.1.2), channel (WP-5.1.3), atomic (WP-5.4.x), Once,
  Barrier, the concurrency checker (`src/concurrency/check.ts`), the language `spawn`/Task[T]
  lowering, the thread pool (WP-5.2.x), parallel matmul (WP-5.3.x).

## Re-verify at head e6f43c75 (round 027, same round)

The review lane's commit 2c223706 rewrote `ops/ledger.json` from a stale snapshot and reverted
this package from `verified` back to `implemented`. The verify lane re-ran the evidence at
head e6f43c75 rather than restoring the status on the strength of the earlier run:

```
WP-5.1.1 verify (re-run at e6f43c75)
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/sync/thread.test.ts at base 738feb29 (test file from 46d94ba7,
          tsc exit 0) -> node --test exit 1, `# tests 4 / # pass 2 / # fail 2`,
          first failure `not ok 3 - thread join: a body that throws asynchronously joins
          with a LockError` — AssertionError, actual `'join: the thread did not report
          within 10000 ms'`, expected to match /late boom/ (10044 ms)
  after:  node --test dist/tests/stdlib/sync/thread.test.js at e6f43c75 -> exit 0,
          `# tests 4 / # pass 4 / # fail 0`
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

Gate at e6f43c75: 2502 tests, 2494 pass, 8 skipped, 0 fail; determinism rebuild hash
6cfb63d38a637bba2cd6a791306f7c364f892e074e6f87dba6d42c40f7b09598. The gate's `node --test`
carries the four thread tests: `ok 1727 - thread spawn and join: two threads run and join`,
`ok 1728 - thread join: a body that throws joins with a LockError`, `ok 1729 - thread join: a
body that throws asynchronously joins with a LockError`, `ok 1730 - thread join: a body that
exits without returning joins with a LockError`.

## Verdict

**verified** — gate green, the two new tests fail at base 738feb29 and pass at head, CLI runs.
The review's blocker (`ops/reviews/WP-5.1.1.md`) is addressed at head.
