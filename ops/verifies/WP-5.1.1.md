# WP-5.1.1 verify

- **Package:** WP-5.1.1 — Thread spawn and join (stdlib-sync, phase 5)
- **Branch:** `ai/phase-4-5` (shared branch, head 81f037d7)
- **Implementing commit:** cac0a470 (base c8c696fa)
- **Verified:** 2027-01-01, round 021, verify lane

```
WP-5.1.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/sync/thread.test.ts -> fail (as expected) — the test file and
          src/stdlib/sync/thread.ts do not exist at c8c696fa; `node --test
          dist/tests/stdlib/sync/thread.test.js` -> exit 1,
          `Could not find '.../dist/tests/stdlib/sync/thread.test.js'`
  after:  tests/stdlib/sync/thread.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 81f037d7

All 20 checks ok, result line `VERIFY PASSED`, exit 0: node >= 20 (v20.20.2); registry in sync;
docs/setu-plan consistent; docs outside the plan consistent; docs site links; public site; HEAD
authored as the owner (Vivek Chaudhary <vivekchaudhary.b@gmail.com>); ledger valid (150
entries); tsc --noEmit; tsc build; node --test (2453 tests, 2447 pass, 6 skipped, 0 fail);
fleet owner check; fleet metrics; diagnostic style + the three catalogue sync checks;
real-program token benchmark; determinism — byte-identical rebuild
d3a41ee7533ff94052f861172983017624751780311f0e62c88b8e08fa82bbd6. (`npm install` was already
present from the earlier round-021 verify run on this clone.)

## Before / after evidence

- **Before:** checked out c8c696fa (cac0a470^). Neither `src/stdlib/sync/thread.ts` nor
  `tests/stdlib/sync/thread.test.ts` exists there (`ls`: No such file or directory for both).
  `npm run build` -> exit 0. `node --test dist/tests/stdlib/sync/thread.test.js` -> exit 1,
  `Could not find '/scratch/work/setu-forge/dist/tests/stdlib/sync/thread.test.js'` — there is
  no thread module at the base, so the acceptance test is red.
- **After:** on ai/phase-4-5 @ 81f037d7, `node --test dist/tests/stdlib/sync/thread.test.js`
  -> exit 0, `# tests 2 / # pass 2 / # fail 0`:
  - `thread spawn and join: two threads run and join` — two `spawn(...)` threads each
    `Atomics.add` a shared `Int32Array` over a `SharedArrayBuffer` and return 11 and 22; both
    joins are ok with their values, the counter reads 2, `joined` is true, and a second join is
    an err Result (`kind: "already-joined"`, `code: "ELOCK"`) with no throw;
  - `thread join: a body that throws joins with a LockError` — a throwing body joins with
    `kind: "join-failed"`, `code: "ELOCK"`, message matching `boom in the worker`, no throw.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- cac0a470 touches `src/stdlib/sync/thread.ts` (new: `spawn(fn, arg)` -> `Result<Thread,
  LockError>` over `node:worker_threads`, `Thread.join()`, `joined`, bounded worker resource
  limits), `tests/stdlib/sync/thread.test.ts` (new, 2 tests) and `CHANGELOG.md`. No
  `docs/setu-plan/**` edit, no new diagnostic code (a failed join is a LockError value), no new
  dependency, and it does not reuse `src/concurrency/check.ts`.
- The brief's open questions stand and are recorded, not answered: no plan page exists for
  this package; `join()` returns `Result<value, LockError>`; the thread is a Node worker
  thread, not the language `spawn`/Task[T] lowering; the no-threads backends (lua.md, php.md)
  are a backend-shim question left to the backend lanes.
- Out of scope, untouched: Mutex, channel, atomic, Once, Barrier (WP-5.1.2–WP-5.1.4), the
  concurrency checker (`src/concurrency/check.ts`), the language `spawn`/Task[T] lowering, the
  thread pool (WP-5.2.x), atomics (WP-5.4.x), parallel matmul (WP-5.3.x).

## Verdict

**verified** — gate green, fails-before / passes-after proven on the acceptance test, CLI runs.
