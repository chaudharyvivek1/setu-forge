# WP-5.1.1 review

- **Package:** WP-5.1.1 — Thread spawn and join (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ d7fa210d — implementing commit cac0a470, fix round 1 at 46d94ba7:
  `src/stdlib/sync/thread.ts` (240 lines), `tests/stdlib/sync/thread.test.ts` (143 lines, 4 tests),
  `CHANGELOG.md` one line
- **Reviewed:** 2027-01-01, round 028, review lane — re-review after the round-023 BLOCK, with a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  `ops/ROADMAP-PHASE-4-5.md` `5.1 std.sync = high`)

## Verdict

**SHIP** — 0 blockers. The round-023 blocker is resolved at head; the nits below do not block.

## Findings

- [nit] `src/stdlib/sync/thread.ts:53-57` (and :190-192) — the header says a thread that runs out of
  memory "is observed through the Worker's `error` and `exit` events, which wake a waiting join at
  once". While the caller is blocked in `Atomics.wait` those events cannot run, and the worker's own
  `process.on("exit")` does not run on a fatal OOM: a heap-exhausting body joins at the timeout
  (15 s with `join(15000)`), not at once. The contract still holds — the process survives and the
  join is a `join-failed` LockError — only the latency claim is overstated. Reword.

- [nit] `tests/stdlib/sync/thread.test.ts:44-82` — the acceptance test still does not prove two
  distinct threads ran: an implementation that called `fn(arg)` inline would also read the counter
  at 2 and return 11/22. Add `assert.notEqual(firstHandle.id, secondHandle.id)` (the ids are
  distinct). Carried over from the first pass.

- [nit] `src/stdlib/sync/thread.ts:220-231` — `timeoutMs` is still unvalidated: `join(-1)` returns
  `join-failed` "within -1 ms" while setting `joined = true` (the handle is spent), and `join(NaN)`
  is an unbounded `Atomics.wait`. Reject non-finite / negative values with an `invalid` LockError.
  Carried over from the first pass.

- [nit] `src/stdlib/sync/thread.ts:165-167` — the comment says the pre-parse catches "a closure that
  needs a binding from the caller's scope"; `new Function("return (" + source + ");")` checks syntax
  only. Reword to match the `invalid` kind at :37-38 ("does not parse on its own"). Carried over.

- [nit] `src/stdlib/sync/thread.ts:70` — `Result` is imported from `../fs/read-at.js`, coupling
  std.sync's public result type to std.fs. Carried over from the first pass.

## The round-023 blocker — resolved

`src/stdlib/sync/thread.ts:200-210` now attaches `worker.on("error", …)` and `worker.on("exit", …)`
(failure recorded, done flag stored with `Atomics.store` and `Atomics.notify`, so a waiting `join`
wakes and returns a `join-failed` LockError Result), and `:120-139` makes the worker report its own
death (`uncaughtException` / `unhandledRejection` / `exit` into `finish`, guarded by `reported`).
Confirmed at head: an asynchronous timer throw joins `join-failed` naming `late boom` in ~28 ms, an
unhandled rejection in ~22 ms, `process.exit(7)` joins `join-failed` "the thread exited with code 7"
in ~17 ms, and the caller process survives each; the two new regression tests
(`tests/stdlib/sync/thread.test.ts:101-143`) fail at base 738feb29 and pass at head. No new blocker
was introduced by the fix: the postMessage-then-`Atomics.store` / `Atomics.wait`-then-
`receiveMessageOnPort` handoff loses no value, a worker that dies before `join` still yields its
recorded failure, and a second join is `already-joined` / `ELOCK`.

## Scope check

In brief: commit 46d94ba7 touches `src/stdlib/sync/thread.ts` (worker self-reporting, Worker
`error`/`exit` listeners, the recorded failure in `join`), `tests/stdlib/sync/thread.test.ts`
(2 → 4 tests) and one `CHANGELOG.md` line, plus lane ops records. No `docs/setu-plan/**` edit, no
new dependency (`package.json` untouched), no new diagnostic code (a failed join is a LockError
value, code `ELOCK`), and it does not reuse `src/concurrency/check.ts`. Out of brief and untouched:
Mutex (WP-5.1.2), channel (WP-5.1.3), the thread pool (WP-5.2.1), atomics (WP-5.4.x), parallel
matmul (WP-5.3.x), the language `spawn`/Task[T] lowering, the no-threads backends (lua.md, php.md).
Acceptance line "Two threads run and join" is met; a second join is an err Result
(`already-joined`, `ELOCK`), asserted at `tests/stdlib/sync/thread.test.ts:73-81`.

## Verifier block (quoted)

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

(`ops/verifies/WP-5.1.1.md`, verified 2027-01-01 round 027.)

## Lane run

`npm ci --silent && npm run build` -> exit 0; `node --test dist/tests/stdlib/sync/thread.test.js`
-> exit 0, `# tests 4 / # pass 4 / # fail 0` at head d7fa210d.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the earlier BLOCK, the verify record and the
files at `ai/phase-4-5` @ 57816bc9, returned **SHIP** — the round-023 blocker is resolved (Worker
`error`/`exit` listeners at `src/stdlib/sync/thread.ts:200-210`, worker self-report at :120-139, the
failure message returned from `join` at :229-231), with probes reproducing the async-throw,
unhandled-rejection, `process.exit(7)` and heap-exhaustion paths (process alive, err Result every
time) and its own run `# tests 4 / # pass 4 / # fail 0`. Its nits are the ones folded in above.

## History

Round 023 first pass + second pass: **BLOCK**, 1 blocker — no `'error'` / `'exit'` listener on the
Worker (`src/stdlib/sync/thread.ts:166-171`), so a worker failing outside the promise chain killed
the caller process. Fixed at 46d94ba7 (round 027), re-verified, and re-reviewed here.
