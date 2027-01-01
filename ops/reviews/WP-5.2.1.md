# WP-5.2.1 review

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 0d5d977a — `src/stdlib/sync/pool.ts` (512 lines),
  `tests/stdlib/sync/pool.test.ts` (7 tests)
- **Reviewed:** 2027-01-01, round 037, review lane — re-review after the round-036 BLOCK and the
  round-037 bug-fix round 3 (fix carried in 47961ca6), with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md` `5.2 thread pool = high`)
- **Diff note:** `git diff main...ai/phase-4-5` shows no hunk for `src/stdlib/sync/pool.ts` or
  its test — `main` (a1439e97) carries the same bytes (the files land in 47961ca6). This review
  is of the files as they stand at head 0d5d977a.

## Verdict

**BLOCK** — 1 blocker. The round-036 blocker (a worker did not serialize promise-returning
tasks) is closed, but the same module-level `current` job is still read by `fail`, so an error
from a task that has already finished fails whichever task is running now and its value is lost.

## Findings

- **[blocker] `src/stdlib/sync/pool.ts:203` (the `fail` handler, `:202-209`, wired at
  `:210-211`)** — `fail` takes the job from the module-level `current`, which with the new
  per-worker queue holds *whichever task is running now*, not the task the error came from. A
  task A that returns a value and leaves a detached rejected promise (e.g. a `setTimeout` that
  rejects) then fails the *next* task B on the same worker: B's real value is lost and its join
  returns `{kind:"join-failed", message:"stray rejection from task A"}`. Reproduced at head
  0d5d977a on `Pool.new(1)`: task A returns "A-done" and schedules a rejection at 50 ms, task B
  is a 500 ms task -> `join A: ok A-done`, `join B: err stray rejection from task A`. This is
  the round-036 symptom ("one task's value lost") on a second path. Every task body already runs
  inside `Promise.resolve().then(() => fn(message.arg))` (`:239-240`), so a throw from the task
  itself is caught by its own chain; the only errors `uncaughtException` / `unhandledRejection`
  can see are detached ones that may belong to an already-finished job. Fix: do not report a job
  result from the global handlers — on either event fail the *slot* (mark the worker dead and
  raise its inflight done words with the error text, the way `failSlot:157-165` does) instead of
  calling `report(current, ...)`.

Nits (do not block):

- [nit] `src/stdlib/sync/pool.ts:443-445` — the closed-early return in `join` skips
  `slot.inflight.delete(done)` at `:458`, so a job joined after `shutdown()` leaves its done word
  in the slot's `inflight` set for the life of the pool. Fix: move the delete above the closed
  check.
- [nit] `src/stdlib/sync/pool.ts:386` — `#replies` is only emptied by a join that finds the entry
  (`:478`); a reply that arrives after its join already returned (timeout, closed-pool early
  return, or the blocker above) stays in the map, as does the reply of a job never joined, since
  `#drain` runs only inside `join`.
- [nit] `src/stdlib/sync/pool.ts:227-229` — the new one-task-at-a-time serialization is a
  behaviour change the header (`:58-65`) does not document, and a task returning a promise that
  never settles wedges that worker for every later task; its `pending` is already 0 after the
  join times out (`:442`), so `#pick` (`:360-374`) keeps handing it work that never runs.
- [nit] `src/stdlib/sync/pool.ts:195` — the uncloneable-value fallback `port.postMessage` inside
  `report` is unguarded and runs inside the queue callback (`:229`); a throw there would reject
  the `queue` promise and stop the worker taking work with no error surfaced.
- [nit] `src/stdlib/sync/pool.ts:33-34` vs `:143-144` — the header says the dispatcher picks the
  worker with the fewest *unfinished* tasks, but `pending` is decremented in `join` (`:442`), not
  on completion, so it is "fewest unjoined tasks".
- [nit] `src/stdlib/sync/pool.ts:278` — `Pool.new()` defaults to `activeThreadCount()` from
  `./threads.js` (WP-5.2.4), a sibling WP's module; works and documented at `:274-276`, recorded
  for the scope line only.

## Scope check

In brief: `src/stdlib/sync/pool.ts` new — fixed-size pool (`#size`, never grows),
`submit(fn, arg) -> Result<Job, LockError>`, `Job.join(timeoutMs?) -> Result`, `shutdown()`;
every failure an err Result, never a throw; the acceptance test `tests/stdlib/sync/pool.test.ts`
"pool: tasks run and complete" (4 workers, 100 tasks, each index written once into its own slot,
4 distinct thread ids, `workersAlive` 0 after shutdown, submit-after-shutdown a `shutdown`/
`ELOCK` Result); worker threads via `node:worker_threads`; no new dependency (imports are
`node:worker_threads`, a type from `../fs/read-at.js`, `./threads.js`); no commented-out code, no
TODO; `src/concurrency/check.ts` and `stringPool` are not reused (named only in the "what is not
here" comment at `:79`); no `docs/setu-plan/**` edit. Out of brief but proportionate: the
worker-death reporting (`failSlot:157-165`, the dead-reply path `:385`, the `process.on("exit")`
reporter) and its two extra tests.

## Verifier block (quoted)

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (22 of 22 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/pool.test.ts at 8215cb18 (47961ca6^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 0;
          node --test dist/tests/stdlib/sync/pool.test.js exit 1,
          `# tests 7 / # pass 6 / # fail 1`;
          first failure `not ok 7 - pool: a worker serializes promise-returning tasks and each
          join returns its own value` — error: 'join AAA: expected ok, got err
          {"kind":"join-failed","code":"ELOCK","message":"join: the task did not finish within
          30000 ms"}'
  after:  tests/stdlib/sync/pool.test.ts at head bd489d38 -> pass (exit 0,
          `# tests 7 / # pass 7 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.2.1.md`, verified 2027-01-01 round 037.)

## Lane run

At head 0d5d977a: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/sync/pool.test.js dist/tests/cli/thread-flag.test.js` -> 14 tests / 14 pass /
0 fail (7 + 7).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief and the files at head, rebuilt the module and
ran adversarial probes (rejection inside a task, a never-settling task, a detached rejected
promise, shutdown with a job in flight, reply-map instrumentation). It returned **BLOCK** on the
`fail` handler at `pool.ts:202-209` and reported the same scenario reproduced (task B joins as
`join-failed: stray rejection from task A`); this lane re-ran the probe at head 0d5d977a and
confirmed it. Its remaining points are recorded above as nits. Verdict folded in: BLOCK.
