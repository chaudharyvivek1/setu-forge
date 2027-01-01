/** WP-5.1.1 acceptance test — thread spawn and join.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.1 "Concurrency primitives", risk high. The branch
 * mission (seed): "The concurrency primitives the runtime needs, implemented over the platform
 * threads of each backend." This package's scope line: "spawn(fn) returns a handle with join."
 * Its acceptance line: "Two threads run and join." `docs/setu-plan/03-stdlib/sync.md`:
 * "Mutex, channel, atomic, once, barrier" (Purpose); error type LockError; "Every function that
 * can fail returns Result, never a panic." `docs/setu-plan/01-language/reference/spawn.md`:
 * "spawn starts a task and returns a Task[T] handle." `docs/setu-plan/04-backends/js.md`:
 * "| threads | worker threads |". Work package: WP-5.1.1.
 *
 * What this test is
 * -----------------
 * `src/stdlib/sync/thread.ts` — the std.sync thread handle over Node's `node:worker_threads`
 * (js.md's "worker threads"): `spawn(fn, arg)` returns `Result<Thread, LockError>`, the handle
 * has `join()` returning `Result<value, LockError>`. The closure is sent to the worker as source
 * and takes its one argument by value (`spawn.md` Rules: "capture by value is required").
 *
 * Sections of the test:
 *   1. "thread spawn and join: two threads run and join" — the acceptance test: two threads
 *      each bump a shared atomic counter (a SharedArrayBuffer, so both really run on their own
 *      OS thread) and each returns its own value; both joins return ok with their values, the
 *      counter reads 2, and a second join on an already-joined handle is an err Result with a
 *      LockError — never a throw;
 *   2. "thread join: a body that throws joins with a LockError" — the worker's failure is a
 *      Result (`join-failed`), never a thrown exception in the caller;
 *   3. "thread join: a body that throws asynchronously joins with a LockError" — a worker that
 *      dies outside its promise chain (an uncaught error event) does not take the caller
 *      process down: join returns a `join-failed` err Result naming the failure;
 *   4. "thread join: a body that exits without returning joins with a LockError" — a worker
 *      that calls `process.exit` fails the join at once instead of blocking the timeout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { spawn } from "../../../src/stdlib/sync/thread.js";

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

test("thread spawn and join: two threads run and join", () => {
  // One 32-bit atomic counter shared by both threads: the only way it can read 2 is that both
  // closures ran, each on its own worker thread.
  const counter = new Int32Array(new SharedArrayBuffer(4));

  const first = spawn((shared: Int32Array) => {
    Atomics.add(shared, 0, 1);
    return 11;
  }, counter);
  const second = spawn((shared: Int32Array) => {
    Atomics.add(shared, 0, 1);
    return 22;
  }, counter);

  const firstHandle = unwrap(first, "spawn first");
  const secondHandle = unwrap(second, "spawn second");

  const firstJoin = firstHandle.join();
  const secondJoin = secondHandle.join();

  assert.equal(firstJoin.tag, "ok");
  assert.equal(secondJoin.tag, "ok");
  assert.equal(firstJoin.tag === "ok" ? firstJoin.value : null, 11);
  assert.equal(secondJoin.tag === "ok" ? secondJoin.value : null, 22);

  // Both threads ran: each bumped the shared counter once.
  assert.equal(Atomics.load(counter, 0), 2);

  // The handle knows it is joined, and a second join is an err Result, never a throw.
  assert.equal(firstHandle.joined, true);
  let again: ReturnType<typeof firstHandle.join> | undefined;
  assert.doesNotThrow(() => {
    again = firstHandle.join();
  });
  assert.equal(again?.tag, "err");
  assert.equal(again?.tag === "err" ? again.error.kind : null, "already-joined");
  assert.equal(again?.tag === "err" ? again.error.code : null, "ELOCK");
  assert.equal(typeof (again?.tag === "err" ? again.error.message : ""), "string");
});

test("thread join: a body that throws joins with a LockError", () => {
  const handle = unwrap(
    spawn(() => {
      throw new Error("boom in the worker");
    }, undefined),
    "spawn throwing thread",
  );

  let joined: ReturnType<typeof handle.join> | undefined;
  assert.doesNotThrow(() => {
    joined = handle.join();
  });
  assert.equal(joined?.tag, "err");
  assert.equal(joined?.tag === "err" ? joined.error.kind : null, "join-failed");
  assert.match(joined?.tag === "err" ? joined.error.message : "", /boom in the worker/);
});

test("thread join: a body that throws asynchronously joins with a LockError", () => {
  // The throw happens in a timer, outside the module's promise chain: Node emits 'error' on the
  // Worker, which without a listener re-throws on the calling thread and kills the process.
  const handle = unwrap(
    spawn(() => {
      return new Promise((resolve) => {
        setTimeout(() => {
          throw new Error("late boom");
        }, 10);
        setTimeout(() => resolve(7), 5000);
      });
    }, undefined),
    "spawn late-throwing thread",
  );

  let joined: ReturnType<typeof handle.join> | undefined;
  assert.doesNotThrow(() => {
    joined = handle.join(10000);
  });
  assert.equal(joined?.tag, "err");
  assert.equal(joined?.tag === "err" ? joined.error.kind : null, "join-failed");
  assert.match(joined?.tag === "err" ? joined.error.message : "", /late boom/);
});

test("thread join: a body that exits without returning joins with a LockError", () => {
  const handle = unwrap(
    spawn(() => {
      process.exit(7);
    }, undefined),
    "spawn exiting thread",
  );

  const started = Date.now();
  let joined: ReturnType<typeof handle.join> | undefined;
  assert.doesNotThrow(() => {
    joined = handle.join(10000);
  });
  assert.equal(joined?.tag, "err");
  assert.equal(joined?.tag === "err" ? joined.error.kind : null, "join-failed");
  assert.match(joined?.tag === "err" ? joined.error.message : "", /exited with code 7/);
  // Fails fast on the worker's exit instead of waiting the whole timeout out.
  assert.ok(Date.now() - started < 5000, "join returned without waiting the timeout");
});
