# WP-5.1.2 verify

- **Package:** WP-5.1.2 — Mutex (stdlib-sync, phase 5)
- **Branch:** `ai/phase-4-5` (shared branch, head ee104c48)
- **Implementing commit:** d8e2c51d (base 2d42d777)
- **Verified:** 2027-01-01, round 025, verify lane

```
WP-5.1.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/sync/mutex.test.ts -> fail (as expected) — at base 2d42d777
          src/stdlib/sync/mutex.ts does not exist; with the test taken from d8e2c51d,
          `npm run build` -> exit 2, `tests/stdlib/sync/mutex.test.ts(43,23): error
          TS2307: Cannot find module '../../../src/stdlib/sync/mutex.js'`, and
          `node --test dist/tests/stdlib/sync/mutex.test.js` -> exit 1,
          `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '.../dist/src/stdlib/sync/mutex.js'` (`# tests 1 / # pass 0 / # fail 1`)
  after:  tests/stdlib/sync/mutex.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ ee104c48

Exit 0, result line `VERIFY PASSED`, 20 of 20 checks ok, 0 `GATE FAILED` lines: node >= 20
(v20.20.2); registry in sync with the plan docs; docs/setu-plan internally consistent; docs
outside the plan consistent; docs site links; public site; HEAD authored as the owner (Vivek
Chaudhary <vivekchaudhary.b@gmail.com>); ledger valid (190 entries, 0 missing, 0 invalid
status); tsc --noEmit; tsc build; node --test (2456 tests, 2450 pass, 6 skipped, 0 fail, 0
cancelled); fleet owner check; fleet metrics; diagnostic style + the three catalogue sync
checks; real-program token benchmark; determinism — byte-identical rebuild
b4ce6991c09a09f70248d8d92b61b2ace18b0b67c3445f8a0fb250c6efbec696.

The gate's `node --test` run includes the acceptance test: `ok 1710 - mutex: the counter test
is exact over 100k increments`, `ok 1711 - mutex with: returns the closure's value and
releases the lock on a throw`, `ok 1712 - mutex lock/unlock: a bad unlock is a LockError
Result, never a throw`.

## Before / after evidence

- **Before:** detached worktree at base 2d42d777 (d8e2c51d^) with
  `tests/stdlib/sync/mutex.test.ts` copied from d8e2c51d. There is no
  `src/stdlib/sync/mutex.ts` at the base. `npm run build` -> exit 2, first error
  `tests/stdlib/sync/mutex.test.ts(43,23): error TS2307: Cannot find module
  '../../../src/stdlib/sync/mutex.js' or its corresponding type declarations.` (then TS18046
  `'mutex' is of type 'unknown'` through the file). `node --test
  dist/tests/stdlib/sync/mutex.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`,
  `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  '/scratch/work/before/dist/src/stdlib/sync/mutex.js' imported from
  '/scratch/work/before/dist/tests/stdlib/sync/mutex.test.js'`. The acceptance test is red at
  the base.
- **After:** on ai/phase-4-5 @ ee104c48, `node --test dist/tests/stdlib/sync/mutex.test.js`
  -> exit 0, `# tests 3 / # pass 3 / # fail 0`:
  - `mutex: the counter test is exact over 100k increments` — 4 worker threads over one
    `SharedArrayBuffer`, each `with(x => x + 1)` 25 000 times; every join is ok, `mutex.value`
    is exactly 100000, `mutex.held` is false;
  - `mutex with: returns the closure's value and releases the lock on a throw` — `with(x => x
    + 5)` on 10 returns 15 and stores 15; a closure that throws is an err Result
    (`closure-failed`, code `ELOCK`) with no throw, the lock is released, the value unchanged
    and the mutex usable again;
  - `mutex lock/unlock: a bad unlock is a LockError Result, never a throw` — unlock never
    held (`not-held`), double unlock (`double-unlock`), and a second lock on a held handle
    (`already-locked`) are err Results with code `ELOCK`; the lock stays usable.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- d8e2c51d touches `src/stdlib/sync/mutex.ts` (new: `Mutex.new(v)`, `Mutex.fromShared(buf)`,
  `lock()`, `unlock()`, `with(fn)` over a `SharedArrayBuffer` lock word + int32 guard; every
  failure a LockError Result with code `ELOCK`; fairness and memory order documented in the
  header: sequentially consistent `Atomics`, no FIFO fairness), `tests/stdlib/sync/mutex.test.ts`
  (new, 3 tests) and `CHANGELOG.md` (one line). No `docs/setu-plan/**` edit, no new diagnostic
  code, no new dependency, and it does not touch `src/concurrency/check.ts`,
  `src/atomic/**` or `src/backend/**`.
- The brief's open questions stand and are recorded, not answered: no plan page exists for
  this package; the mutex is not reentrant (`already-locked`); lock fairness is not promised
  and memory order is sequentially consistent; the "single-threaded no-op" JS lowering and
  the no-threads backends (lua.md, php.md) are backend-emit questions left to WP-5.1.4.
- Out of scope, untouched: spawn/join (WP-5.1.1, `src/stdlib/sync/thread.ts`), channels
  (WP-5.1.3), backend emit (WP-5.1.4), atomics (WP-5.4.x), the lock-order declaration and its
  E6010 checker, Once/Barrier, the thread pool (WP-5.2.x), parallel matmul (WP-5.3.x).

## Verdict

**verified** — gate green, fails-before / passes-after proven on the acceptance test, CLI runs.
