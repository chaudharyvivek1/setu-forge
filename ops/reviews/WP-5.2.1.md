# WP-5.2.1 review

- **Package:** WP-5.2.1 — Pool (stdlib-sync, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 1b8e811d — `src/stdlib/sync/pool.ts` (499 lines),
  `tests/stdlib/sync/pool.test.ts` (6 tests)
- **Reviewed:** 2027-01-01, round 036, review lane — re-review after the round-033 BLOCK (fix
  round 2), with a second reviewer pass (independent reviewer sub-agent, high-risk tier,
  `ops/ROADMAP-PHASE-4-5.md` `5.2 thread pool = high`)
- **Diff note:** the integrate lane rebased the branch, so the round-033 fix content
  (`JOIN_SLICE_MS`, `failSlot`, `slot.inflight`, the worker's `dead` reply) now sits inside
  commit 50da93be; the review is of the files as they stand at head 1b8e811d.

## Verdict

**BLOCK** — 1 blocker. The round-033 blocker (a job queued behind a dead worker sat out the
timeout) is closed, but a worker still does not serialize its tasks: two promise-returning
tasks on one worker overwrite the single `current` job, so one task's value is lost and its
join reports a timeout.

## Prior blocker — closed at head

- **Queued job behind a dead worker** (`src/stdlib/sync/pool.ts:157-165`, `:372`, `:436-444`) —
  fixed. `failSlot` now runs from `#drain` when the worker posts its own `dead` reply (`:372`),
  raises every done word in `slot.inflight`, and `join` waits in 50 ms slices draining the port
  between them (`:441-442`). Reproduced at head 1b8e811d: `Pool.new(1)`, a task that calls
  `process.exit(3)`, a second job queued behind it -> the queued join returns `join-failed` /
  `ELOCK` "the worker exited with code 3" in ~100 ms, not the 30 s timeout. 6/6 pool tests pass
  at head.

## Findings

- [blocker] `src/stdlib/sync/pool.ts:219` (with `:189-200`, `:227-232`) — **a worker does not
  serialize its tasks; a promise-returning task's value is lost.** The worker body keeps one
  module-level `current` job, overwritten the moment the next `run` message arrives (`:219`),
  and dispatches the next task without waiting for the previous task's promise to settle
  (`:227-232`, `.then(() => fn(message.arg))`). `report` (`:189-200`) reads the shared `current`
  while each promise chain still closes over its own `message.id`, so task A's reply is posted
  under A's id while task B's done word is raised — or the value is dropped outright when
  `current` is null (`:191`). Reproduced at head 1b8e811d: pool of 1,
  `submit(async (a) => { await new Promise(r => setTimeout(r, a.ms)); return a.tag }, { tag: "AAA", ms: 200 })`
  then `{ tag: "BBB", ms: 50 }` -> job 1 joins `err join-failed "join: the task did not finish
  within 2000 ms"` (value "AAA" gone), job 2 joins `ok "BBB"`. Reversed delays give
  "the worker did not report a value" on job 2. This contradicts the module's own contract
  (`:63-65`, "an unfinished task waits in its worker's queue") and is the same "told it timed
  out instead of what happened" failure the round-033 blocker was about; every test in
  `tests/stdlib/sync/pool.test.ts:61-88` uses a synchronous task, so the suite cannot see it.
  Fix: report per job (pass the job `{ id, done }` into `report` instead of reading `current`)
  and chain the tasks per worker (`let queue = Promise.resolve(); queue = queue.then(() =>
  fn(message.arg))`), keeping `current` only for the uncaught/exit report; add a test that
  submits two promise-returning tasks to `Pool.new(1)` and asserts both joins return their own
  value.

Nits (do not block):

- [nit] `src/stdlib/sync/pool.ts:71-72` vs `:430-432` — the header says a job in flight at
  shutdown joins with `join-failed`, but a 300 ms task submitted, then `shutdown()`, then
  `join(1000)` returns `ok` — the worker finishes and posts its reply before it handles the
  shutdown message. Either the doc or the early return should say which it is.
- [nit] `src/stdlib/sync/pool.ts:430-432` — that early return skips `slot.inflight.delete(done)`
  (`:445`), leaving the done word in the Set for the life of the pool.
- [nit] `src/stdlib/sync/pool.ts:450-454` — the 100 x 1 ms reply spin still runs when
  `slot.failure` is already set; break out when `slot.failure !== undefined`.
- [nit] `src/stdlib/sync/pool.ts:424` — `join(timeoutMs)` is unvalidated: `join(-1)` / `join(0)`
  consume the handle with a `join-failed ... within -1 ms` message, `join(NaN)` waits forever.
- [nit] `src/stdlib/sync/pool.ts:488` — `shutdown()` blocks in `Atomics.wait` per slot; a worker
  busy in a synchronous task cannot answer the shutdown message (up to 30 s per slot).
- [nit] `src/stdlib/sync/pool.ts:482` — `if (!slot.alive) continue;` means a slot whose worker
  already died never gets `port.close()` (`:491`) or `worker.terminate()` (`:495`).
- [nit] `src/stdlib/sync/pool.ts:201-205` — a stray async throw from an already-finished task
  fails whichever task is `current` (same `current`-based attribution family as the blocker).
- [nit] `src/stdlib/sync/pool.ts:113` — pool.ts declares its own `LockError` beside thread.ts,
  threads.ts, mutex.ts, channel.ts and deque.ts; six copies of the same error type will drift.
- [nit] `src/stdlib/sync/pool.test.ts:201-203` — the post-death submit asserts only `tag`/`code`
  (`ELOCK`), not `kind` ("shutdown").
- [nit] `src/stdlib/sync/pool.ts:265` — `Pool.new()` now defaults to `activeThreadCount()` from
  WP-5.2.4 fix round 1 (f887aa39), not from this brief; harmless on the shared branch.

## Scope check

In brief: `src/stdlib/sync/pool.ts` (the pool: submit/join/shutdown, worker lifecycle, the
LockError Results) and `tests/stdlib/sync/pool.test.ts` (the acceptance test "pool: tasks run
and complete" plus the death/queue cases). No `docs/setu-plan/**` edit, no new dependency, no
commented-out code, no TODO. Out of brief and untouched: the deque (WP-5.2.2), cores (WP-5.2.3),
the `-t` flag (WP-5.2.4), WP-5.1.x, parallel matmul (WP-5.3.x).

## Verifier block (quoted)

```
WP-5.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/sync/pool.test.ts at e227ab30 (5216a58d^) with the head's test file
          -> fail (as expected): npx tsc -p tsconfig.json exit 0;
          node --test dist/tests/stdlib/sync/pool.test.js exit 1,
          `# tests 6 / # pass 4 / # fail 2`;
          first failure `not ok 3 - pool: a worker that dies mid-task joins with a LockError at
          once` — the input did not match the regular expression /the worker exited with code 3/,
          actual 'join: the task did not finish within 30000 ms' (30 058 ms);
          second `not ok 4 - pool: a job queued behind a dead worker joins with the death, even
          when joined first` — same mismatch, 30 028 ms
  after:  tests/stdlib/sync/pool.test.ts at head 8fb16647 -> pass (exit 0,
          `# tests 6 / # pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.2.1.md`, verified 2027-01-01 round 034.)

## Lane run

At head 1b8e811d: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/sync/pool.test.js` -> 6 tests / 6 pass / 0 fail. Async-task repro (the
blocker) fails as quoted above.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the prior review, the verify block and the
files at `ai/phase-4-5`, confirmed the round-033 blocker is closed (queued join wakes in ~106 ms
with "the worker exited with code 3"; 10/10 runs of the 6-test suite clean) and returned
**BLOCK** on the `current`-job race above (`pool.ts:219` with `:189-200`, `:227-232`),
reproduced deterministically. Its nits are folded in above. Verdict folded in: BLOCK.
