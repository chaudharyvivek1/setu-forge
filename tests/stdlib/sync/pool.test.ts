/** WP-5.2.1 acceptance test — the std.sync thread pool.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. The branch mission
 * (seed): "A pool sized to the physical core count that keeps threads alive between tokens,
 * with a work-stealing queue for uneven rows." This package's scope line: "A pool with a fixed
 * size and a submit call." Its acceptance line: "The pool of 4 runs 100 tasks." This package's
 * brief (`ops/briefs/WP-5.2.1.md`): `src/stdlib/sync/pool.ts` — a `Pool` with a fixed size,
 * `submit(fn)` and `shutdown()`, over worker threads that stay alive between submits.
 * `docs/setu-plan/03-stdlib/sync.md`: error type LockError, "Every function that can fail
 * returns Result, never a panic." `docs/setu-plan/04-backends/js.md`: "| threads | worker
 * threads |". Work package: WP-5.2.1.
 *
 * What this test is
 * -----------------
 * `Pool.new(4)` -> `Result<Pool, LockError>`; `pool.submit(fn, arg)` ->
 * `Result<Job, LockError>`; `job.join(timeoutMs?)` -> `Result<value, LockError>` (the same
 * handle shape WP-5.1.1's `Thread.join` has); `pool.shutdown()` stops the workers;
 * `pool.workersAlive` and `pool.size` say what the pool is doing.
 *
 * Sections of the test:
 *   1. "pool: tasks run and complete" — the acceptance test: a pool of size 4, 100 tasks each
 *      writing their own index into their own slot of a shared array, every join returns ok
 *      with its task's index, every slot holds its own index and every task ran exactly once,
 *      4 distinct worker thread ids were seen (4 workers were alive), `shutdown()` stops them
 *      (`workersAlive` 0) and a submit to the shut-down pool is a LockError Result, not a throw;
 *   2. "pool: a task that throws joins with a LockError" — a failing task is a `join-failed`
 *      err Result in the caller, never a throw, and the worker stays alive for the next task;
 *   3. "pool: submit on a shut-down pool is a LockError Result" — the error path of shutdown,
 *      on its own, and shutdown is idempotent;
 *   4. "pool: Pool.new refuses a size that is not a positive integer" — a bad size is an
 *      `invalid` LockError Result, never a throw.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Pool } from "../../../src/stdlib/sync/pool.js";

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

/** One task's argument: its own index, the shared slot array, the run counter and the thread ids. */
interface TaskArg {
  readonly index: number;
  readonly slots: Int32Array;
  readonly ran: Int32Array;
  readonly threads: Int32Array;
}

/**
 * The task body. It is sent to the worker as its own source (spawn.md: capture by value), so it
 * must be self-contained: it reaches nothing from this file's scope, only its argument and
 * `require` in the worker.
 */
function writeSlot(a: TaskArg): number {
  const { threadId } = require("node:worker_threads") as { threadId: number };
  Atomics.add(a.ran, a.index, 1);
  Atomics.store(a.slots, a.index, a.index);
  for (let k = 0; k < a.threads.length; k++) {
    const seen = Atomics.load(a.threads, k);
    if (seen === threadId) break;
    if (seen === 0 && Atomics.compareExchange(a.threads, k, 0, threadId) === 0) break;
  }
  return a.index;
}

/** A task body that throws: the pool must report it as a LockError Result, never a throw. */
function thrower(_a: number): number {
  throw new Error("boom in a pool task");
}

test("pool: tasks run and complete", () => {
  const pool = unwrap(Pool.new(4), "Pool.new(4)");
  assert.equal(pool.size, 4);
  assert.equal(pool.workersAlive, 4);

  const tasks = 100;
  const slots = new Int32Array(new SharedArrayBuffer(4 * tasks));
  const ran = new Int32Array(new SharedArrayBuffer(4 * tasks));
  const threads = new Int32Array(new SharedArrayBuffer(4 * 64));

  const jobs = [];
  for (let index = 0; index < tasks; index++) {
    jobs.push(unwrap(pool.submit(writeSlot, { index, slots, ran, threads }), `submit task ${index}`));
  }

  // Wait for all of them: every join is ok and returns its own task's index.
  for (const [index, job] of jobs.entries()) {
    assert.equal(unwrap(job.join(30000), `join task ${index}`), index);
  }

  // Every task ran exactly once, and each wrote its own index into its own slot.
  for (let index = 0; index < tasks; index++) {
    assert.equal(Atomics.load(ran, index), 1, `task ${index} ran exactly once`);
    assert.equal(Atomics.load(slots, index), index, `slot ${index} holds its own index`);
  }

  // Four workers were alive and four distinct worker threads did the work.
  assert.equal(pool.workersAlive, 4);
  const ids = Array.from(threads).filter((id) => id !== 0);
  assert.equal(ids.length, 4, `4 distinct worker threads ran tasks, saw ${JSON.stringify(ids)}`);
  assert.equal(new Set(ids).size, 4);

  // shutdown() stops them.
  const stopped = pool.shutdown();
  assert.equal(stopped.tag, "ok");
  assert.equal(pool.workersAlive, 0);

  // Submitting to a shut-down pool is a LockError Result, never a throw.
  let after: ReturnType<typeof pool.submit> | undefined;
  assert.doesNotThrow(() => {
    after = pool.submit(writeSlot, { index: 0, slots, ran, threads });
  });
  assert.equal(after?.tag, "err");
  assert.equal(after?.tag === "err" ? after.error.kind : null, "shutdown");
  assert.equal(after?.tag === "err" ? after.error.code : null, "ELOCK");
  assert.equal(typeof (after?.tag === "err" ? after.error.message : ""), "string");
});

test("pool: a task that throws joins with a LockError", () => {
  const pool = unwrap(Pool.new(2), "Pool.new(2)");
  try {
    const job = unwrap(pool.submit(thrower, 1), "submit throwing task");
    let joined: ReturnType<typeof job.join> | undefined;
    assert.doesNotThrow(() => {
      joined = job.join(30000);
    });
    assert.equal(joined?.tag, "err");
    assert.equal(joined?.tag === "err" ? joined.error.kind : null, "join-failed");
    assert.equal(joined?.tag === "err" ? joined.error.code : null, "ELOCK");
    assert.match(joined?.tag === "err" ? joined.error.message : "", /boom in a pool task/);

    // The worker survived the throw: the pool still runs the next task.
    const slots = new Int32Array(new SharedArrayBuffer(4));
    const ran = new Int32Array(new SharedArrayBuffer(4));
    const threads = new Int32Array(new SharedArrayBuffer(4 * 8));
    const next = unwrap(pool.submit(writeSlot, { index: 0, slots, ran, threads }), "submit after throw");
    assert.equal(unwrap(next.join(30000), "join after throw"), 0);
    assert.equal(Atomics.load(ran, 0), 1);
  } finally {
    pool.shutdown();
  }
  assert.equal(pool.workersAlive, 0);
});

test("pool: submit on a shut-down pool is a LockError Result", () => {
  const pool = unwrap(Pool.new(1), "Pool.new(1)");
  const slots = new Int32Array(new SharedArrayBuffer(4));
  const ran = new Int32Array(new SharedArrayBuffer(4));
  const threads = new Int32Array(new SharedArrayBuffer(4 * 4));

  assert.equal(pool.shutdown().tag, "ok");
  // shutdown is idempotent.
  assert.equal(pool.shutdown().tag, "ok");
  assert.equal(pool.workersAlive, 0);

  let result: ReturnType<typeof pool.submit> | undefined;
  assert.doesNotThrow(() => {
    result = pool.submit(writeSlot, { index: 0, slots, ran, threads });
  });
  assert.equal(result?.tag, "err");
  assert.equal(result?.tag === "err" ? result.error.kind : null, "shutdown");
  assert.equal(result?.tag === "err" ? result.error.code : null, "ELOCK");
  // Nothing ran.
  assert.equal(Atomics.load(ran, 0), 0);
});

test("pool: Pool.new refuses a size that is not a positive integer", () => {
  for (const size of [0, -1, 1.5, Number.NaN]) {
    let made: ReturnType<typeof Pool.new> | undefined;
    assert.doesNotThrow(() => {
      made = Pool.new(size);
    });
    assert.equal(made?.tag, "err", `Pool.new(${size}) is an err Result`);
    assert.equal(made?.tag === "err" ? made.error.kind : null, "invalid");
    assert.equal(made?.tag === "err" ? made.error.code : null, "ELOCK");
  }
});
