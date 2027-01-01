# WP-5.2.1 review

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 920d1c22 — `src/stdlib/sync/pool.ts` (475 lines),
  `tests/stdlib/sync/pool.test.ts` (5 tests); implementing commit 3343b21c, fix round 1 at
  16d5caea (the only change since the round-028 BLOCK)
- **Reviewed:** 2027-01-01, round 033, review lane — re-review after the round-028 BLOCK, with a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  `ops/ROADMAP-PHASE-4-5.md` `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head 920d1c22.

## Verdict

**BLOCK** — 1 blocker: the round-028 blocker is only half closed. A job queued behind a dead
worker still sits out the whole timeout and is told it timed out.

## Prior blocker — partly closed

- [fixed, in-flight task] `src/stdlib/sync/pool.ts:190` + `:308–316` — the worker now reports
  its own death through the port and `failSlot` raises the done word of the in-flight task, so
  the task that kills the worker wakes at once. Reproduced at head (`Pool.new(1)`, a task that
  calls `process.exit(3)`, `join(400)`): 23 ms,
  `join-failed: "join-failed: the worker exited with code 3"`, `workersAlive` 0, and a later
  submit is `shutdown`/`ELOCK` ("the pool has no live worker left"). Round 028's measured
  30 s stall for the in-flight task is gone.
- [still open, queued job] `src/stdlib/sync/pool.ts:359` with `:308–316` and `:420` — the
  round-028 review's own blocker text covered the queued job as well ("A second job queued
  behind it on the same slot also sat out its own full timeout (400 ms, join-failed again), so
  one dead worker costs the caller 30 s per queued job"). That half is unchanged at head; see
  the finding below.

## Findings

- [blocker] `src/stdlib/sync/pool.ts:359` (with `:308–316`, `:402`, `:420`) — a job queued
  behind a dead worker still parks the caller for the full timeout and is misdiagnosed as a
  timeout instead of the death. The wake-up the fix added lives in `failSlot` (:308), which only
  runs from the main-side `worker.on("error")` / `worker.on("exit")` listeners (:317–327) — an
  event-loop turn the caller cannot take while it is blocked in
  `Atomics.wait(done, 0, 0, timeoutMs)` at :420. The worker's own exit report (:190) raises only
  `current`, the one task it was running, never the jobs queued in its port behind it. `#drain`
  does receive the dead reply, but :359 only sets `slot.alive = false`: it does not record
  `slot.failure` and does not raise the done words in `slot.inflight` (:402) — the Set the fix
  added for exactly this. Reproduced at head:

  ```
  const pool = Pool.new(1).value;
  const a = pool.submit(exiter, 0).value;   // process.exit(3) in the worker
  const b = pool.submit(slow, 50).value;    // queued behind it on the same slot
  a.join(400)  -> 28 ms  join-failed: "join-failed: the worker exited with code 3"
  b.join(400)  -> 400 ms join-failed: "join: the task did not finish within 400 ms"
  ```

  With the default timeout that is a 30 s stall per queued job with a wrong diagnosis (the
  second reviewer measured 30024 ms). It contradicts the module's own claim at :49–50 and the
  fix's commit message ("raise the done word of every in-flight task on the slot"). Fix: (a)
  lift `failSlot` onto the `Slot` and have `#drain` (:359) treat a `dead` reply as a slot
  failure — set `slot.alive = false`, set `slot.failure`, `Atomics.store(1)` + `notify` every
  done word in `slot.inflight`; (b) because the caller may join the queued job before anything
  has drained the port (the second reviewer measured 402 ms with the join order reversed), wait
  in short slices (`Atomics.wait(done, 0, 0, 50)` in a loop, `#drain` between slices, return
  `slot.failure` as soon as it is set); (c) extend `tests/stdlib/sync/pool.test.ts:157` to
  submit two tasks and join both — the current test only checks that a *new* submit is refused.

Nits (do not block; the round-028 nits, unchanged unless noted):

- [nit] `src/stdlib/sync/pool.ts:458` — `shutdown()` still does `if (!slot.alive) continue;`, so
  a slot whose worker already died never gets `port.close()` (:467) or `worker.terminate()`
  (:471).
- [nit] `src/stdlib/sync/pool.ts:71–72` vs `:417–419` — the header says a job in flight at
  shutdown joins with `join-failed`, but a task that finishes during `shutdown()` returns ok
  (measured: 300 ms task + `shutdown()` + `join(1000)` -> `{"tag":"ok","value":300}`).
- [nit] `src/stdlib/sync/pool.ts:174–181` — `Atomics.store(job.done, 0, 1)` at :179 is outside a
  `finally`; if the fallback `postMessage` at :177 also throws, the done flag is never raised.
- [nit] `src/stdlib/sync/pool.ts:106–113` — the module still declares its own
  `PoolErrorKind`/`LockError` beside `thread.ts`'s in the same std.sync directory.
- [nit] `src/stdlib/sync/pool.ts:411` — `join(timeoutMs)` is still unvalidated: `join(-1)`
  consumes the handle and returns `join-failed: "…within -1 ms"`; `join(NaN)` blocks with no
  bound at all (`Atomics.wait` treats NaN as +∞).
- [nit] `src/stdlib/sync/pool.ts:231`, `:360`, `:441` — `#replies` is still pruned only on a
  successful `join`.
- [nit, new in the fix] `src/stdlib/sync/pool.ts:417–421` — when `join` returns early because
  the pool was shut down, `slot.inflight.delete(done)` at :421 is never reached, so the done
  word stays in the Set for the life of the pool.
- [nit, new in the fix] `src/stdlib/sync/pool.ts:426–430` — the 100 x 1 ms reply spin runs even
  when `slot.failure` is already set; break out of the loop when the slot is known dead.

## Scope check

In brief: `src/stdlib/sync/pool.ts` and `tests/stdlib/sync/pool.test.ts` only, one
`CHANGELOG.md:7` line. No new diagnostic code, no `docs/setu-plan/**` edit, no new dependency
(`node:worker_threads` as `thread.ts`, plus the type-only `Result` import), no commented-out
code, no TODO; `src/concurrency/check.ts` and `stringPool` are named in the header prose only.
Out of brief and untouched: the work-stealing deque (WP-5.2.2), the core-count default
(WP-5.2.3), pool sizing from a setting (WP-5.2.4), the WP-5.1.x primitives, parallel matmul
(WP-5.3.x). The acceptance test meets the brief: pool of 4, 100 tasks, each run once with its
own index in its own slot, 4 distinct worker thread ids, `shutdown()` stops them, submit on a
shut-down pool is a `shutdown` LockError Result and does not throw. The fix's new test
(`pool: a worker that dies mid-task joins with a LockError at once`) covers the in-flight task
only.

## Verifier block (quoted)

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/pool.test.ts -> fail (as expected) — worktree at 3343b21c with the test file from 16d5caea, `npx tsc -p tsconfig.json` exit 0, `node --test dist/tests/stdlib/sync/pool.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`, first failure `not ok 3 - pool: a worker that dies mid-task joins with a LockError at once` — "The input did not match the regular expression /the worker exited with code 3/" (the join hung to its timeout, ~60 s)
  after:  tests/stdlib/sync/pool.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.2.1.md`, verified 2027-01-01 round 031.)

## Lane run

`npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/stdlib/sync/pool.test.js` ->
exit 0, `# tests 5 / # pass 5 / # fail 0` at head 920d1c22. Probes at the same head: one
`process.exit(3)` task -> join in 23 ms with the death named, `workersAlive` 0, next submit
`shutdown`/`ELOCK`; a second job queued behind it -> 400 ms and "did not finish within 400 ms"
(the blocker above).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the round-028 review and the files at
`ai/phase-4-5`, built the module and returned **BLOCK** on the same point: `failSlot` runs only
on an event-loop turn the blocked caller cannot take, and `#drain` at :359 does not record
`slot.failure` or raise the done words of the queued jobs. It measured the queued job at
30024 ms under the default timeout, 401 ms at `join(400)`, and 1526 ms in a pool of 4 for the
one job that landed on the dying slot. It confirmed the in-flight case is fixed (60 consecutive
dead-worker runs, 0 bad, max 26 ms) and that a worker dying while idle is handled. Its new nits
(`slot.inflight` leak on the shutdown early return, the reply spin when the slot is already
dead) and the round-028 nits it re-measured are folded in above.
