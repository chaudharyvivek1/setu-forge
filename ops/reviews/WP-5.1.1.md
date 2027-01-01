# WP-5.1.1 review

- **Package:** WP-5.1.1 — Thread spawn and join (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 59c5b748 — implementing commit cac0a470: `src/stdlib/sync/thread.ts`
  (new, 205 lines), `tests/stdlib/sync/thread.test.ts` (new, 94 lines, 2 tests), `CHANGELOG.md:7`
- **Reviewed:** 2027-01-01, round 023, review lane — first pass, then a second reviewer pass
  (independent reviewer sub-agent, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `5.1 std.sync = high`)

## Verdict

**BLOCK** — 1 blocker.

## Findings

- [blocker] `src/stdlib/sync/thread.ts:166–171` (join at :186–201) — the `Worker` is created with
  no `'error'` and no `'exit'` listener anywhere in the module, and only the synchronous
  constructor throw is caught (:172–176). In Node a Worker that emits `'error'` with no listener
  re-throws it on the calling thread, so a worker that fails outside the module's own promise
  chain kills the caller process with an uncaught exception instead of returning a Result.
  Reproduced at head (built `dist/src/stdlib/sync/thread.js`):
  `spawn(() => new Promise((res) => { setTimeout(() => { throw new Error("late boom"); }, 10);
  setTimeout(() => res(7), 200); }))` + `join()` returned `join-failed` after the 30 s timeout
  and then the process died with `Emitted 'error' event on Worker instance ... Error: late boom`
  (node exit 1). The second reviewer pass reproduced the same with a heap-exhausting body
  (`ERR_WORKER_OUT_OF_MEMORY`, exit 1), and found that a body that calls `process.exit(7)`
  blocks the caller for the whole timeout (1002 ms at `join(1000)`) before failing. This
  contradicts the module's own guarantee at `thread.ts:40–41` ("Nothing here throws: a join
  failure or a bad handle is an err Result, never a panic"), the brief §5 ("returned as Result,
  never a panic") and `docs/setu-plan/03-stdlib/sync.md` ("Every function that can fail returns
  Result, never a panic"). Fix: right after the Worker is constructed (:171) attach
  `worker.on("error", …)` and `worker.on("exit", …)`; if the done flag is not yet set, record the
  failure message and `Atomics.store(flag, 0, 1); Atomics.notify(flag, 0)` so the pending `join`
  returns a `join-failed` LockError Result naming the worker's failure (and fails fast on exit
  rather than waiting the timeout). Add a regression test for a body that throws
  asynchronously and one that exits without returning — the process must survive and `join`
  must return an err Result.

Nits (do not block; fix with the blocker if cheap):

- [nit] `src/stdlib/sync/thread.ts:153–155` — the comment says the pre-parse catches "a closure
  that needs a binding from the caller's scope". `new Function("return (" + source + ");")`
  only checks syntax: `spawn((a) => a + captured, 1)` returns ok and later joins with
  `join-failed: captured is not defined`. Reword the comment (the `invalid` kind at :85 and
  :158 is "does not parse on its own").
- [nit] `src/stdlib/sync/thread.ts:190–191` — `timeoutMs` is not validated: `join(-1)` returns
  `join-failed` "within -1 ms" while setting `joined = true`, permanently spending a handle on a
  running thread; `join(NaN)` is an infinite `Atomics.wait`. Reject non-finite / negative
  values with an `invalid` LockError.
- [nit] `src/stdlib/sync/thread.ts:195–196` — when the flag was set but `receiveMessageOnPort`
  returns undefined, the message still says "did not report within N ms"; a distinct message
  for the no-reply case would be accurate.
- [nit] `tests/stdlib/sync/thread.test.ts:39–77` — the acceptance test asserts values and the
  shared counter but not that two threads really ran: an implementation that called `fn(arg)`
  inline on the calling thread would also read counter 2 and return 11/22. Assert the two
  handles' `id`s differ (or a body blocked on a shared flag released from outside).
- [nit] `src/stdlib/sync/thread.ts:48–49, 106` — say explicitly that a timed-out join still sets
  `joined = true` and drops the worker's value, since `joined` reads as "its value was taken".
- [nit] `src/stdlib/sync/thread.ts:69` — `Result` is imported from `../fs/read-at.js`, coupling
  std.sync's public result type to std.fs (three modules already declare their own).

## Scope check

In brief: commit cac0a470 touches `src/stdlib/sync/thread.ts` (new: `spawn(fn, arg)` ->
`Result<Thread, LockError>` over `node:worker_threads`, `Thread.join()`, `joined`, bounded
worker resource limits), `tests/stdlib/sync/thread.test.ts` (new, 2 tests) and one
`CHANGELOG.md:7` line, plus the `ops/ledger.json` status flip (lane bookkeeping). No
`docs/setu-plan/**` edit, no new dependency (`package.json` untouched), no new diagnostic code
(a failed join is a LockError value), and it does not reuse `src/concurrency/check.ts`. Out of
scope and untouched: Mutex, channel, atomic, Once, Barrier (WP-5.1.2–WP-5.1.4), the thread
pool (WP-5.2.x), the atomics (WP-5.4.x), parallel matmul (WP-5.3.x), the language
`spawn`/Task[T] lowering. The optional `arg` parameter is the one addition the brief's open
questions left open (it is how the test shares its counter).

Brief premises recorded: no plan page exists for this package — stale,
`docs/setu-plan/07-engineering/workpackages/WP-5.1.1.md` exists and its acceptance line is
"Two threads run and join" (met) plus "the docs page for the changed behaviour is updated in
the same pull request" (the module header documents the behaviour; `03-stdlib/sync.md` must
not be edited per the brief).

Lane check: `npm install`; `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/sync/thread.test.js` -> 2 of 2 pass, 0 fail at head 59c5b748; the crash probe
above runs against `dist/src/stdlib/sync/thread.js` at the same head.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the diff of cac0a470, the brief, the roadmap and
`src/stdlib/sync/thread.ts` at head, returned **BLOCK** with the same blocker (no `'error'` /
`'exit'` listener on the Worker, `thread.ts:164–176` — reproduced twice at head: an
asynchronous throw and a heap exhaustion, both kill the calling process with exit 1 after the
join returned `join-failed`; a `process.exit(7)` body blocks join the whole timeout). It also
ran probes that held up: the postMessage-then-`Atomics.store` / `Atomics.wait`-then-
`receiveMessageOnPort` handoff loses nothing (a join long after the worker exited still
returns ok), a non-cloneable return is `join-failed`, a non-cloneable argument is
`spawn-failed`, a second join is `already-joined`, 12 concurrent spawns all ok. Its nits
(pre-parse comment, `join(-1)`/`join(NaN)`, the inline-fake gap in the test, the `Result`
import, the stale `CHANGELOG`-adjacent ledger file) are folded in above.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.1.1.md`, verified 2027-01-01 round 021.)
