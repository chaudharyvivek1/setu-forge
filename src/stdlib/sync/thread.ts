/** Setu Forge — the std.sync thread (WP-5.1.1, "Thread spawn and join").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.1 "Concurrency primitives", risk high. Branch
 * mission (seed): "The concurrency primitives the runtime needs, implemented over the platform
 * threads of each backend." This package's scope line: "spawn(fn) returns a handle with join."
 * Its acceptance line: "Two threads run and join." `docs/setu-plan/03-stdlib/sync.md`: error type
 * LockError, "Every function that can fail returns Result, never a panic", "Every primitive
 * documents its fairness and memory order." `docs/setu-plan/01-language/reference/spawn.md`:
 * "spawn starts a task and returns a Task[T] handle"; "A spawned closure may not capture a
 * reference to a local mut binding; capture by value is required."
 * `docs/setu-plan/04-backends/js.md`: "| threads | worker threads |". Work package: WP-5.1.1.
 *
 * What this module is
 * -------------------
 * The std.sync thread handle over the platform thread of the JS backend — Node's
 * `node:worker_threads`, js.md's "worker threads":
 *
 *   spawn(fn, arg) -> Result<Thread, LockError>    start a thread running `fn(arg)`
 *   thread.join()  -> Result<value, LockError>     wait for it and take its value
 *   thread.joined                                  true once join() has returned
 *
 * The closure is sent to the worker as source and takes its one argument by value (structured
 * clone): that is spawn.md's "capture by value is required" — a closure that reaches out to a
 * binding in the caller's scope cannot see it in the worker. Shared state travels as a
 * `SharedArrayBuffer` (cloned as a share, not a copy), which is what the atomic counter in the
 * acceptance test uses.
 *
 * The Result
 * ----------
 * The same shape `src/stdlib/fs/read-at.ts` uses: `{ tag: "ok", value }` / `{ tag: "err", error }`.
 * The error type of std.sync is LockError (sync.md, At a glance):
 *
 *   { kind: "already-joined", code: "ELOCK", message }   a second join on the same handle
 *   { kind: "join-failed",    code: "ELOCK", message }   the body threw, the value would not
 *                                                        clone, or the thread did not report
 *   { kind: "spawn-failed",   code: "ELOCK", message }   the platform refused to start a thread
 *   { kind: "invalid",        code: "ELOCK", message }   `fn` is not a function, or its source
 *                                                        does not parse on its own
 *
 * Nothing here throws: a join failure or a bad handle is an err Result, never a panic
 * (sync.md, Acceptance checks).
 *
 * Fairness and memory order
 * -------------------------
 * spawn and join are happens-before edges: everything the body did before it posted its value is
 * visible to the caller after join returns (the worker stores the done flag with
 * `Atomics.store` and notifies; the caller waits on it with `Atomics.wait`, sequentially
 * consistent). join blocks the calling thread until the worker reports, or until its timeout
 * (default 30 s) — a timed-out join is a `join-failed` err Result. The scheduler's fairness
 * between threads is the operating system's; this module promises none. The acceptance test
 * bumps its shared counter with `Atomics.add`, sequentially consistent.
 *
 * A thread's isolate is bounded (256 MB old generation, 32 MB young, 16 MB code range) so that a
 * thread cannot reserve the process's whole address space — two threads in one process must both
 * fit. A thread that runs out of memory, throws outside its promise chain, or exits without
 * reporting is observed through the Worker's `error` and `exit` events, which wake a waiting
 * join at once: its join is a `join-failed` err Result, and the caller process survives.
 *
 * What is not here
 * ----------------
 * Mutex, channel, atomic, Once and Barrier (WP-5.1.2–WP-5.1.4), the thread pool (WP-5.2.x), the
 * atomics (WP-5.4.x), the language `spawn`/Task[T] lowering (spawn.md, the runtime scheduler) and
 * the compiler-side concurrency checker `src/concurrency/check.ts` (WP-069, E6007/E6010/E6011),
 * which is a different thing: a checker, not a thread. Backends with no threads (lua.md, php.md)
 * are a backend-shim question, not this module's. No diagnostic code: a failed join is a
 * LockError value.
 */
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";

import type { Result } from "../fs/read-at.js";

/** The one code a LockError carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** How long join waits for the worker before it gives up, in milliseconds. */
export const DEFAULT_JOIN_TIMEOUT_MS = 30_000;

/** The bounds of one thread's isolate, so a thread cannot reserve the process's whole address space. */
const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  codeRangeSizeMb: 16,
};

/** What kind of failure a LockError is. */
export type LockErrorKind = "already-joined" | "join-failed" | "spawn-failed" | "invalid";

/** The error value of std.sync: what failed and a message. */
export interface LockError {
  readonly kind: LockErrorKind;
  readonly code: string;
  readonly message: string;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function lockError(kind: LockErrorKind, message: string): Result<never, LockError> {
  return { tag: "err", error: { kind, code: LOCK_CODE, message } };
}

/** A started thread: its id, whether it has been joined, and the join itself. */
export interface Thread<R> {
  /** The platform thread id of the worker. */
  readonly id: number;
  /** True once `join()` has returned (ok or err). */
  readonly joined: boolean;
  /** Wait for the thread and take its value. A second join is an err Result, never a throw. */
  join(timeoutMs?: number): Result<R, LockError>;
}

/** The body the worker runs: `fn`'s source, its argument by value, the reply port and the flag. */
function workerSource(source: string): string {
  return [
    'const { workerData } = require("node:worker_threads");',
    `const fn = (${source});`,
    "const { arg, port, done } = workerData;",
    "const flag = new Int32Array(done);",
    "const finish = (message) => {",
    "  if (reported) return;",
    "  reported = true;",
    "  try {",
    "    port.postMessage(message);",
    "  } catch (error) {",
    '    port.postMessage({ ok: false, message: "join-failed: the value would not clone: " + String((error && error.message) || error) });',
    "  }",
    "  Atomics.store(flag, 0, 1);",
    "  Atomics.notify(flag, 0);",
    "};",
    "let reported = false;",
    "const failed = (error) => finish({ ok: false, message: String((error && error.message) || error) });",
    // The worker reports its own death: a throw outside the promise chain, an unhandled rejection,
    // or a body that ends the worker. Otherwise the caller, blocked in Atomics.wait, would never
    // see the Worker's 'error'/'exit' event (they need the caller's event loop) and join would sit
    // out the whole timeout — or the process would die on an uncaught 'error' event.
    'process.on("uncaughtException", failed);',
    'process.on("unhandledRejection", failed);',
    'process.on("exit", (code) => finish({ ok: false, message: "the thread exited with code " + code }));',
    "Promise.resolve()",
    "  .then(() => fn(arg))",
    "  .then(",
    "    (value) => finish({ ok: true, value }),",
    "    (error) => failed(error),",
    "  );",
  ].join("\n");
}

/** The message a worker posts back: its value, or the text of what went wrong. */
type Reply = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string };

/**
 * Start a thread running `fn(arg)` and return a handle with `join()`.
 *
 * `fn` is sent to the worker as its own source and receives `arg` by value (structured clone), so
 * it must be self-contained — it cannot see bindings from the caller's scope. A `SharedArrayBuffer`
 * in `arg` is shared with the worker, not copied.
 */
export function spawn<A, R>(fn: (arg: A) => R, arg?: A): Result<Thread<R>, LockError> {
  if (typeof fn !== "function") {
    return lockError("invalid", "spawn: fn is not a function");
  }
  const source = fn.toString();
  try {
    // Parse the closure's source on its own, the way the worker will: a closure that needs a
    // binding from the caller's scope fails here instead of in a worker that never reports.
    new Function(`return (${source});`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return lockError("invalid", `spawn: the closure is not self-contained (${detail})`);
  }

  const { port1, port2 } = new MessageChannel();
  const done = new Int32Array(new SharedArrayBuffer(4));

  let worker: Worker;
  try {
    worker = new Worker(workerSource(source), {
      eval: true,
      workerData: { arg, port: port2, done: done.buffer },
      transferList: [port2],
      resourceLimits: WORKER_RESOURCE_LIMITS,
    });
  } catch (error) {
    port1.close();
    const detail = error instanceof Error ? error.message : String(error);
    return lockError("spawn-failed", `spawn: the platform refused a thread (${detail})`);
  }

  // The worker's own failures must not reach the caller as an uncaught 'error' event (Node
  // re-throws one that has no listener, killing the caller process). Record the failure and
  // wake a waiting join, so join returns a join-failed LockError Result instead.
  let failure: string | undefined;
  const failFast = (message: string): void => {
    if (Atomics.load(done, 0) !== 0) return;
    failure = message;
    Atomics.store(done, 0, 1);
    Atomics.notify(done, 0);
  };
  worker.on("error", (error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error);
    failFast(`join: the thread threw ${detail}`);
  });
  worker.on("exit", (code: number) => {
    failFast(
      code === 0
        ? "join: the thread ended without reporting a value"
        : `join: the thread exited with code ${code}`,
    );
  });

  let joined = false;
  const handle: Thread<R> = {
    get id(): number {
      return worker.threadId;
    },
    get joined(): boolean {
      return joined;
    },
    join(timeoutMs: number = DEFAULT_JOIN_TIMEOUT_MS): Result<R, LockError> {
      if (joined) {
        return lockError("already-joined", "join: this thread has already been joined");
      }
      const status = Atomics.wait(done, 0, 0, timeoutMs);
      joined = true;
      const reply = receiveMessageOnPort(port1);
      port1.close();
      void worker.terminate().catch(() => {});
      if (status === "timed-out" || reply === undefined) {
        if (failure !== undefined) return lockError("join-failed", failure);
        return lockError("join-failed", `join: the thread did not report within ${timeoutMs} ms`);
      }
      const message = reply.message as Reply;
      if (message.ok) return ok(message.value as R);
      return lockError("join-failed", message.message);
    },
  };

  return ok(handle);
}
