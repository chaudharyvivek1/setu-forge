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
 *      `invalid` LockError Result, never a throw;
 *   5. "pool: a worker that dies mid-task joins with a LockError at once" — a task that ends
 *      its worker is reported as a `join-failed` LockError that names the death, not as a
 *      timeout, and the dead slot takes no more work — and a job queued behind it on the same
 *      slot joins with the death too, joined after it or before it.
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

/** A task that ends its worker thread outright (`process.exit(3)` in the worker). */
function exiter(_a: number): number {
  process.exit(3);
  return 0;
}

/** A task that would run for a while: queued behind a dying task it must never be waited on. */
function slow(_a: number): number {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  return 0;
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

test("pool: a worker that dies mid-task joins with a LockError at once", () => {
  const pool = unwrap(Pool.new(1), "Pool.new(1)");
  try {
    const job = unwrap(pool.submit(exiter, 0), "submit exiting task");
    // A second job queued behind it on the same slot: it never runs, and its join must name the
    // death at once rather than sit out the timeout.
    const queued = unwrap(pool.submit(slow, 0), "submit queued task");
    const started = Date.now();
    let joined: ReturnType<typeof job.join> | undefined;
    assert.doesNotThrow(() => {
      joined = job.join(30000);
    });
    const elapsed = Date.now() - started;
    assert.equal(joined?.tag, "err");
    assert.equal(joined?.tag === "err" ? joined.error.kind : null, "join-failed");
    assert.equal(joined?.tag === "err" ? joined.error.code : null, "ELOCK");
    assert.match(joined?.tag === "err" ? joined.error.message : "", /the worker exited with code 3/);
    assert.ok(elapsed < 5000, `join reported the death, not the timeout (${elapsed} ms)`);

    // The queued job is joined too: the death reaches it, not the timeout.
    const queuedStarted = Date.now();
    let queuedJoined: ReturnType<typeof queued.join> | undefined;
    assert.doesNotThrow(() => {
      queuedJoined = queued.join(30000);
    });
    const queuedElapsed = Date.now() - queuedStarted;
    assert.equal(queuedJoined?.tag, "err");
    assert.equal(queuedJoined?.tag === "err" ? queuedJoined.error.kind : null, "join-failed");
    assert.equal(queuedJoined?.tag === "err" ? queuedJoined.error.code : null, "ELOCK");
    assert.match(
      queuedJoined?.tag === "err" ? queuedJoined.error.message : "",
      /the worker exited with code 3/,
    );
    assert.ok(queuedElapsed < 5000, `the queued job reported the death, not the timeout (${queuedElapsed} ms)`);

    // The dead worker is not handed more work: the submit is a LockError Result, not a 30 s
    // wait for a task that will never run.
    const after = pool.submit(exiter, 0);
    assert.equal(after.tag, "err");
    assert.equal(after.tag === "err" ? after.error.code : null, "ELOCK");
  } finally {
    pool.shutdown();
  }
  assert.equal(pool.workersAlive, 0);
});

test("pool: a job queued behind a dead worker joins with the death, even when joined first", () => {
  const pool = unwrap(Pool.new(1), "Pool.new(1)");
  try {
    const job = unwrap(pool.submit(exiter, 0), "submit exiting task");
    const queued = unwrap(pool.submit(slow, 0), "submit queued task");
    // Join the queued job first: nothing has drained the port yet, so the wait must wake up
    // when the worker's death report arrives, not when the timeout runs out.
    const started = Date.now();
    let queuedJoined: ReturnType<typeof queued.join> | undefined;
    assert.doesNotThrow(() => {
      queuedJoined = queued.join(30000);
    });
    const elapsed = Date.now() - started;
    assert.equal(queuedJoined?.tag, "err");
    assert.equal(queuedJoined?.tag === "err" ? queuedJoined.error.kind : null, "join-failed");
    assert.equal(queuedJoined?.tag === "err" ? queuedJoined.error.code : null, "ELOCK");
    assert.match(
      queuedJoined?.tag === "err" ? queuedJoined.error.message : "",
      /the worker exited with code 3/,
    );
    assert.ok(elapsed < 5000, `the queued job reported the death, not the timeout (${elapsed} ms)`);
    assert.equal(job.join(30000).tag, "err");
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

/** A task that returns a promise settling after `arg.ms` with `arg.tag`: one task at a time. */
function delayed(a: { tag: string; ms: number }): Promise<string> {
  return new Promise((resolve) => setTimeout(() => resolve(a.tag), a.ms));
}

test("pool: a worker serializes promise-returning tasks and each join returns its own value", () => {
  const pool = unwrap(Pool.new(1), "Pool.new(1)");
  try {
    // Two promise-returning tasks on one worker: the second waits for the first to settle, so
    // neither task's job is overwritten and each join returns the value its own task produced.
    const first = unwrap(pool.submit(delayed, { tag: "AAA", ms: 200 }), "submit AAA");
    const second = unwrap(pool.submit(delayed, { tag: "BBB", ms: 50 }), "submit BBB");
    assert.equal(unwrap(first.join(30000), "join AAA"), "AAA");
    assert.equal(unwrap(second.join(30000), "join BBB"), "BBB");
  } finally {
    pool.shutdown();
  }
  assert.equal(pool.workersAlive, 0);
});

/** A task that returns its value and leaves a detached rejected promise behind (round-037
 *  blocker: a stray rejection from a finished task must not fail the next task on its worker). */
function strayRejector(a: { ms: number }): string {
  setTimeout(() => {
    Promise.reject(new Error("stray rejection from task A"));
  }, a.ms);
  return "A-done";
}

test("pool: a stray rejection from a finished task does not fail the next task", () => {
  const pool = unwrap(Pool.new(1), "Pool.new(1)");
  try {
    // One worker, so both tasks run on the same slot. A returns at once and leaves a rejection
    // that fires 50 ms later, while B is still running. B must still return its own value.
    const a = unwrap(pool.submit(strayRejector, { ms: 50 }), "submit A");
    const b = unwrap(pool.submit(delayed, { tag: "B-done", ms: 300 }), "submit B");
    assert.equal(unwrap(a.join(30000), "join A"), "A-done");
    assert.equal(unwrap(b.join(30000), "join B"), "B-done");

    // The worker is still alive and takes the next task.
    const c = unwrap(pool.submit(delayed, { tag: "C-done", ms: 10 }), "submit C");
    assert.equal(unwrap(c.join(30000), "join C"), "C-done");
  } finally {
    pool.shutdown();
  }
  assert.equal(pool.workersAlive, 0);
});
