# WP-5.1.2 review

- **Package:** WP-5.1.2 — Mutex (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ e6f43c75 — `src/stdlib/sync/mutex.ts` (new, 262 lines),
  `tests/stdlib/sync/mutex.test.ts` (new, 223 lines, 3 tests), `CHANGELOG.md:9`
- **Reviewed:** 2027-01-01, round 027, review lane — first pass, then a second reviewer pass
  (independent reviewer sub-agent, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `5.1 std.sync = high`)
- **Diff note:** `main` already contains `mutex.ts` / `mutex.test.ts` identically (the integrate
  lane squash-merged the branch files under 738feb29), so `git diff main...ai/phase-4-5` is
  empty for them and shows only the `CHANGELOG.md` line; the branch-head files were reviewed
  directly.

## Verdict

**SHIP** — 0 blockers, 8 nits.

## Findings

No blockers. The lock word protocol is sound: `lock()` is a `compareExchange(0 -> 1)` loop with
a value-guarded `Atomics.wait` on the same word (mutex.ts:199–203), and `unlock()` stores 0
before `Atomics.notify` (:221–225), so a notify that arrives between a failed CAS and the wait
makes the wait return "not-equal" at once — no lost wakeup. `#held` is per handle, so a bad
unlock is a `not-held` / `double-unlock` Result, and a re-entrant lock is `already-locked`
(:196–198, :214–219). `with()` releases the lock on success, on a throw and on a non-int32
return (:243–260). Both reviewer passes built the package (tsc clean) and ran the acceptance
test: `node --test dist/tests/stdlib/sync/mutex.test.js` -> `# tests 3 / # pass 3 / # fail 0`,
counter exact at 100000 over 4 worker threads. The second pass stress-ran 8 and 16 worker
threads (160000 increments, exact every run) and mutated `lock()`/`unlock()` to no-ops to
confirm the counter test fails when the lock is broken.

Nits (do not block):

- [nit] `src/stdlib/sync/mutex.ts:235` — `with<R>(fn: (value: number) => R): Result<R, LockError>`
  over-promises: the runtime only returns ok when the closure returned an int32 (:251), so
  `mutex.with(() => "hi")` type-checks yet can never be ok (returns err `invalid`). Declare
  `fn: (value: number) => number` or constrain `R extends number`.
- [nit] `src/stdlib/sync/mutex.ts:220` — `this.#held = false` runs before the CAS at :221
  validates the lock word; on the CAS-failure branch (:221–224) the handle has already mutated
  its own state while returning `not-held`, so a following `unlock()` reports `double-unlock`.
  Move the flag update after the CAS or restore it on the error branch.
- [nit] `src/stdlib/sync/mutex.ts:258–259` — `with()` discards the Result of its final
  `unlock()`. If the closure itself calls `mutex.unlock()`, `with` still returns ok and stores
  the guard at :258 after the lock is already released (reproduced:
  `m.with(v => { m.unlock(); return v + 1 })` -> ok, value written while the lock word is 0).
  Re-check `this.#held` before the store, or propagate the unlock Result.
- [nit] `src/stdlib/sync/mutex.ts:199–203` — no terminal failure path if the holder dies holding
  the lock: the word stays 1 and later `lock()` calls wait forever (reproduced: a worker that
  locks and exits leaves the main thread's `lock()` hanging; killed at 10 s). Same as Python's
  `threading.Lock` / Go's `sync.Mutex`, but worth documenting next to the non-reentrancy note
  at :40–44, or recording an owner thread id and returning a poisoned LockError.
- [nit] `src/stdlib/sync/mutex.ts:196–203` — `#held` is per handle, so two handles on the same
  buffer in one thread (e.g. `Mutex.new(0)` + `Mutex.fromShared(m.buffer)`) deadlock in
  `Atomics.wait` instead of returning a Result (reproduced, killed at 10 s). State in the header
  that at most one handle per thread may lock a given buffer.
- [nit] `src/stdlib/sync/mutex.ts:202` — `Atomics.wait` on a contended lock blocks the calling
  thread (in Node it is allowed on the main thread and freezes the event loop until a worker
  releases). One line in the fairness/memory-order block (:70–78) would say so.
- [nit] `tests/stdlib/sync/mutex.test.ts:109–146` — the counter test proves exclusion but not
  the wake-up path: deleting `Atomics.notify` (:225) still passes exactly, because the
  `WAIT_SLICE_MS = 100` timeout at :202 masks a missing notify. No test asserts `lock()` blocks
  while another thread holds the word. Also the `invalid` kind (:154–156, :166–171, :236–238,
  :251–257) is untested.
- [nit] `src/stdlib/sync/mutex.ts:127–129, 29–30` — the guarded value is int32-only while
  mutex.md says "A mutex guards a value"; documented in the header as following from the
  SharedArrayBuffer layout, but it narrows the language reference.

## Scope check

In brief. Files: `src/stdlib/sync/mutex.ts` (new), `tests/stdlib/sync/mutex.test.ts` (new),
one `CHANGELOG.md` line. No `docs/setu-plan/**` edit, no `src/concurrency/check.ts`, no
`src/atomic/**`, no `src/backend/**`, no new dependency (`package.json` untouched; the only
import is the type-only `Result` from `../fs/read-at.js`, :89), no TODO or commented-out code.
Fairness and memory order are documented at :70–78 (sequentially consistent Atomics, no FIFO
order, no starvation bound) and the non-reentrant decision at :40–44. The brief's open
questions (no plan page, int32 guard, capacity of the API) are recorded, not silently answered.
Out of scope, untouched: spawn/join (WP-5.1.1), channels (WP-5.1.3), backend emit (WP-5.1.4),
atomics (WP-5.4.x), E6010 checker, Once/Barrier, thread pool (WP-5.2.x), parallel matmul
(WP-5.3.x).

## Verifier block (ops/verifies/WP-5.1.2.md, quoted)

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
