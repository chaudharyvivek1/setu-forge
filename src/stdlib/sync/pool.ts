/** Setu Forge — the std.sync thread pool (WP-5.2.1, "Pool").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. Branch mission (seed):
 * "A pool sized to the physical core count that keeps threads alive between tokens, with a
 * work-stealing queue for uneven rows." This package's scope line: "A pool with a fixed size and
 * a submit call." Its acceptance line: "The pool of 4 runs 100 tasks." This package's brief
 * (`ops/briefs/WP-5.2.1.md`): `Pool` with a fixed size, `submit(fn)` and `shutdown()`, over
 * worker threads that stay alive between submits. `docs/setu-plan/03-stdlib/sync.md`: error type
 * LockError, "Every function that can fail returns Result, never a panic", "Every primitive
 * documents its fairness and memory order". `docs/setu-plan/01-language/reference/spawn.md`:
 * "spawn starts a task and returns a Task[T] handle. The task runs on the runtime's scheduler."
 * `docs/setu-plan/04-backends/js.md`: "| threads | worker threads |". Work package: WP-5.2.1.
 *
 * What this module is
 * -------------------
 * The std.sync thread pool over the platform threads of the JS backend — Node's
 * `node:worker_threads` (js.md, "worker threads"), the same threads WP-5.1.1's `spawn` starts:
 *
 *   Pool.new(size)              -> Result<Pool, LockError>      a pool of `size` worker threads
 *   pool.submit(fn, arg?)       -> Result<Job, LockError>       hand one task to a worker
 *   job.join(timeoutMs?)        -> Result<R, LockError>         wait for it and take its value
 *   pool.shutdown()             -> Result<void, LockError>      stop the workers
 *   pool.size, pool.workersAlive, pool.closed                   the fixed size, the live worker
 *                                                               count, whether it is shut down
 *
 * The workers are started once, in `Pool.new`, and stay alive between submits — that is the
 * branch mission's "keeps threads alive between tokens". A submit is one message to a worker
 * (no thread is created or joined per task); the closure is sent to the worker as its own
 * source and takes its one argument by value (structured clone), the same rule as WP-5.1.1's
 * `spawn`: a closure that reaches out to a binding in the caller's scope cannot see it in the
 * worker, and shared state travels as a `SharedArrayBuffer` (cloned as a share, not a copy).
 *
 * `submit` picks the live worker with the fewest unfinished tasks, round-robin on a tie, so a
 * batch of submits spreads evenly over the pool. There is no stealing between workers here —
 * that is WP-5.2.2's work-stealing deque, out of scope for this package.
 *
 * The Result
 * ----------
 * The same shape `src/stdlib/fs/read-at.ts`, `src/stdlib/sync/thread.ts` and
 * `src/stdlib/sync/mutex.ts` use: `{ tag: "ok", value }` / `{ tag: "err", error }`. The error
 * type of std.sync is LockError (sync.md, At a glance), `{ kind, code: "ELOCK", message }`:
 *
 *   kind "shutdown"        submit on a pool that has been shut down, or a pool with no live
 *                          worker left
 *   kind "invalid"         a bad argument: a size that is not a positive integer, `fn` that is
 *                          not a function, a closure whose source does not parse on its own, an
 *                          argument that will not clone to the worker
 *   kind "spawn-failed"    the platform refused to start a worker thread
 *   kind "join-failed"     the task threw, its value would not clone, the worker died, the join
 *                          timed out, or the pool was shut down before the task finished
 *   kind "already-joined"  a second join on the same job handle
 *
 * Nothing here throws: a shut-down pool, a bad size, a task that throws and a timed-out join are
 * err Results, never a panic (sync.md, Acceptance checks).
 *
 * Fairness and memory order
 * -------------------------
 * A job's completion is an `Atomics.store` of its done flag by the worker and an `Atomics.wait`
 * on it by the caller, with the default (sequentially consistent) order: everything the task
 * wrote before it returned — including into a `SharedArrayBuffer` — is visible to the caller
 * after `join` returns. Which worker runs a given task is the dispatcher's choice (fewest
 * unfinished tasks, round-robin on a tie) and the order tasks finish in is the OS scheduler's;
 * this module promises no FIFO order and no starvation bound. The pool is fixed-size: the worker
 * count never grows, and a submit never blocks the caller — an unfinished task waits in its
 * worker's queue.
 *
 * Shutdown
 * --------
 * `shutdown()` sends each worker a shutdown message and waits for it to confirm (it stores its
 * exit flag and exits), then terminates it as a backstop and closes the port. It is idempotent.
 * A job still in flight at shutdown joins with a `join-failed` err Result, and a submit after
 * shutdown is a `shutdown` LockError Result.
 *
 * What is not here
 * ----------------
 * The work-stealing deque (WP-5.2.2), the CPU-count default itself (WP-5.2.3, read through
 * `activeThreadCount()` of WP-5.2.4), the primitives of WP-5.1.x (thread, mutex, channel, atomic,
 * Once, Barrier), the language `par for` lowering, the compiler-side concurrency checker
 * `src/concurrency/check.ts` (WP-069) and `stringPool` in `src/backend/wasm/emit.ts` — all
 * unrelated. A target with "| threads | no |" (lua.md, php.md) is a backend-shim question, not
 * this module's: no diagnostic code is added here.
 */
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";
import type { MessagePort } from "node:worker_threads";

import type { Result } from "../fs/read-at.js";
import { activeThreadCount } from "./threads.js";

/** The one code a LockError carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** How long join waits for a task before it gives up, in milliseconds. */
export const DEFAULT_JOIN_TIMEOUT_MS = 30_000;

/** How long shutdown waits for one worker to confirm that it stopped, in milliseconds. */
const SHUTDOWN_TIMEOUT_MS = 30_000;

/** One slice of a join's wait: the caller drains the port between slices, so a worker's death
 *  reaches the jobs queued behind it while their join is still waiting. */
const JOIN_SLICE_MS = 50;

/** The bounds of one worker's isolate, so a pool of four cannot reserve the whole address space. */
const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  codeRangeSizeMb: 16,
};

/** What kind of failure a LockError of std.sync's pool is. */
export type PoolErrorKind = "shutdown" | "invalid" | "spawn-failed" | "join-failed" | "already-joined";

/** The error value of std.sync: what failed and a message. Same shape as `thread.ts`'s LockError. */
export interface LockError {
  readonly kind: PoolErrorKind;
  readonly code: string;
  readonly message: string;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function lockError(kind: PoolErrorKind, message: string): Result<never, LockError> {
  return { tag: "err", error: { kind, code: LOCK_CODE, message } };
}

/** A submitted task: its id, and the join that waits for its value. */
export interface Job<R> {
  /** The task's id inside its pool. */
  readonly id: number;
  /** True once `join()` has returned (ok or err). */
  readonly joined: boolean;
  /** Wait for the task and take its value. A second join is an err Result, never a throw. */
  join(timeoutMs?: number): Result<R, LockError>;
}

/** One worker of the pool: the thread, the main side of its port, its exit flag and its queue. */
interface Slot {
  readonly worker: Worker;
  readonly port: MessagePort;
  readonly exit: Int32Array;
  alive: boolean;
  /** Tasks handed to this worker whose join has not returned yet. */
  pending: number;
  /** The done words of the tasks handed to this worker and not yet joined, so that the
   *  worker's death can raise each of them and wake every waiting join. */
  readonly inflight: Set<Int32Array>;
  /** What killed the worker, when it died; `join` reports it instead of the timeout text. */
  failure: string | undefined;
}

/**
 * Mark `slot` dead and raise the done word of every task it still holds — the one it was running
 * and every job queued in its port behind that one — so each waiting join wakes at once with a
 * join-failed LockError Result that names the death instead of the timeout.
 */
function failSlot(slot: Slot, message: string): void {
  slot.alive = false;
  if (slot.failure === undefined) slot.failure = message;
  for (const done of slot.inflight) {
    if (Atomics.load(done, 0) !== 0) continue;
    Atomics.store(done, 0, 1);
    Atomics.notify(done, 0);
  }
}

/** The message a worker posts back: its value, or the text of what went wrong. */
type Reply =
  | { readonly type: "done"; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly type: "done"; readonly id: number; readonly ok: false; readonly message: string; readonly dead?: boolean };

/** A scratch word to sleep on while a reply that the done flag promised is read. */
const PAUSE = new Int32Array(new SharedArrayBuffer(4));

/**
 * The worker body: it stays alive for the life of the pool and runs one task per `run` message.
 *
 * `new Function("require", ...)` compiles the task's source inside a scope that has `require`,
 * so a task can reach the worker's own `node:worker_threads` (its `threadId`); a task still sees
 * nothing of the caller's scope, which is spawn.md's "capture by value is required".
 */
function poolWorkerSource(): string {
  return [
    'const { workerData } = require("node:worker_threads");',
    "const { port, exitFlag } = workerData;",
    "const exitWords = new Int32Array(exitFlag);",
    "let current = null;",
    "let queue = Promise.resolve();",
    // Which job an async operation belongs to: a task's body runs inside its own store, so a
    // detached promise it leaves behind still names the job it came from when it rejects.
    'const { AsyncLocalStorage } = require("node:async_hooks");',
    "const jobStore = new AsyncLocalStorage();",
    // Report one finished task: post its reply, then raise its done flag and wake its joiner.
    "const report = (job, message) => {",
    "  if (job === null) return;",
    "  try {",
    "    port.postMessage(message);",
    "  } catch (error) {",
    '    port.postMessage({ type: "done", id: job.id, ok: false, message: "join-failed: the value would not clone: " + String((error && error.message) || error) });',
    "  }",
    "  Atomics.store(job.done, 0, 1);",
    "  Atomics.notify(job.done, 0);",
    "};",
    // A task that throws outside its promise chain fails THAT task at once instead of leaving the
    // caller blocked in Atomics.wait until the timeout. The job is the one the error came from
    // (`jobStore`, set when the task body ran), never whichever task happens to be `current` now:
    // a detached rejection left behind by a finished task must not fail the next task on this
    // worker. A job that already reported its own result is settled and is left alone.
    "const fail = (error) => {",
    "  const job = jobStore.getStore();",
    "  if (job === undefined || job === null || job.settled) return;",
    "  job.settled = true;",
    "  if (job === current) current = null;",
    '  report(job, { type: "done", id: job.id, ok: false, message: String((error && error.message) || error) });',
    "};",
    'process.on("uncaughtException", fail);',
    'process.on("unhandledRejection", fail);',
    // A task that ends the worker reports its own death: the caller is blocked in Atomics.wait
    // and cannot service the Worker's 'exit' event, so the joiner would sit out the whole
    // timeout and be told it timed out rather than that the worker died.
    'process.on("exit", (code) => {',
    "  if (current === null) return;",
    '  report(current, { type: "done", id: current.id, ok: false, dead: true, message: "join-failed: the worker exited with code " + code });',
    "});",
    'port.on("message", (message) => {',
    '  if (message.type === "shutdown") {',
    "    port.close();",
    "    Atomics.store(exitWords, 0, 1);",
    "    Atomics.notify(exitWords, 0);",
    "    process.exit(0);",
    "  }",
    '  if (message.type !== "run") return;',
    "  const done = new Int32Array(message.done);",
    "  const job = { id: message.id, done, settled: false };",
    // One task at a time per worker: a task starts only after the one before it has settled and
    // posted its reply, so a promise-returning task never has its job overwritten by the next.
    "  queue = queue.then(() => {",
    "    current = job;",
    "    let fn;",
    "    try {",
    '      fn = new Function("require", "return (" + message.source + ");")(require);',
    "    } catch (error) {",
    "      current = null;",
    '      report(job, { type: "done", id: message.id, ok: false, message: "the closure is not self-contained: " + String((error && error.message) || error) });',
    "      return;",
    "    }",
    "    return Promise.resolve()",
    "      .then(() => jobStore.run(job, () => fn(message.arg)))",
    "      .then(",
    "        (value) => { if (job.settled) return; job.settled = true; current = null; report(job, { type: \"done\", id: message.id, ok: true, value }); },",
    "        (error) => { if (job.settled) return; job.settled = true; current = null; report(job, { type: \"done\", id: message.id, ok: false, message: String((error && error.message) || error) }); },",
    "      );",
    "  });",
    "});",
  ].join("\n");
}

/** The worker body, built once and sent to every worker of every pool. */
const POOL_WORKER_SOURCE = poolWorkerSource();

/**
 * A fixed-size pool of worker threads that stay alive between submits.
 *
 * `Pool.new(size)` starts `size` worker threads once; `submit(fn, arg)` hands one task to a
 * worker and returns a `Job` whose `join()` waits for the value; `shutdown()` stops the workers.
 */
export class Pool {
  readonly #slots: Slot[] = [];
  readonly #size: number;
  /** Replies that arrived and have not been taken by their join yet, by task id. */
  readonly #replies = new Map<number, Reply>();
  #nextJobId = 1;
  #nextWorker = 0;
  #closed = false;

  private constructor(size: number) {
    this.#size = size;
  }

  /**
   * A new pool of `size` worker threads. A size that is not a positive integer is `invalid`.
   * With no size the pool is sized to `activeThreadCount()` (WP-5.2.4): the `-t N` count when
   * one was given, otherwise the CPU-count default of WP-5.2.3 (`defaultPoolSize` in
   * `cores.ts`).
   */
  static new(size: number = activeThreadCount()): Result<Pool, LockError> {
    if (typeof size !== "number" || !Number.isInteger(size) || size < 1) {
      return lockError("invalid", `Pool.new: the pool size must be a positive integer, got ${String(size)}`);
    }
    const pool = new Pool(size);
    for (let k = 0; k < size; k++) {
      const started = pool.#startWorker();
      if (started.tag === "err") {
        // A half-built pool is not a pool: stop the workers that did start.
        pool.shutdown();
        return started;
      }
    }
    return ok(pool);
  }

  /** The fixed size of the pool: how many worker threads it was built with. */
  get size(): number {
    return this.#size;
  }

  /** How many worker threads are alive right now. */
  get workersAlive(): number {
    let alive = 0;
    for (const slot of this.#slots) if (slot.alive) alive++;
    return alive;
  }

  /** True once `shutdown()` has been called. */
  get closed(): boolean {
    return this.#closed;
  }

  /** Start one worker thread and keep its port and exit flag. */
  #startWorker(): Result<void, LockError> {
    const { port1, port2 } = new MessageChannel();
    const exitFlag = new Int32Array(new SharedArrayBuffer(4));
    let worker: Worker;
    try {
      worker = new Worker(POOL_WORKER_SOURCE, {
        eval: true,
        workerData: { port: port2, exitFlag: exitFlag.buffer },
        transferList: [port2],
        resourceLimits: WORKER_RESOURCE_LIMITS,
      });
    } catch (error) {
      port1.close();
      const detail = error instanceof Error ? error.message : String(error);
      return lockError("spawn-failed", `Pool.new: the platform refused a thread (${detail})`);
    }
    const slot: Slot = {
      worker,
      port: port1,
      exit: exitFlag,
      alive: true,
      pending: 0,
      inflight: new Set(),
      failure: undefined,
    };
    // A worker's own failure must not reach the caller as an uncaught 'error' event (Node
    // re-throws one with no listener, killing the caller process): mark it dead, so a submit
    // skips it, and raise the done word of every task it still holds, so a waiting join wakes
    // at once with a join-failed LockError Result that names the death instead of the timeout.
    worker.on("error", (error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      failSlot(slot, `join: the worker died (${detail})`);
    });
    worker.on("exit", (code: number) => {
      failSlot(
        slot,
        code === 0
          ? "join: the worker ended without reporting a value"
          : `join: the worker exited with code ${code}`,
      );
    });
    // The pool, not the event loop, owns the threads: an idle pool does not keep the process up.
    worker.unref();
    this.#slots.push(slot);
    return ok(undefined);
  }

  /** The live worker with the fewest unfinished tasks, round-robin on a tie. */
  #pick(): Slot | undefined {
    let best: Slot | undefined;
    let bestIndex = -1;
    for (let k = 0; k < this.#slots.length; k++) {
      const index = (this.#nextWorker + k) % this.#slots.length;
      const slot = this.#slots[index];
      if (slot === undefined || !slot.alive) continue;
      if (best === undefined || slot.pending < best.pending) {
        best = slot;
        bestIndex = index;
      }
    }
    if (bestIndex >= 0) this.#nextWorker = (bestIndex + 1) % this.#slots.length;
    return best;
  }

  /** Read every reply that has reached the main side of `slot`'s port into the reply table. */
  #drain(slot: Slot): void {
    for (;;) {
      const received = receiveMessageOnPort(slot.port);
      if (received === undefined) return;
      const reply = received.message as Reply;
      if (reply !== null && typeof reply === "object" && typeof reply.id === "number") {
        // The worker reported its own death: the slot is gone, so the next submit skips it, and
        // every job still queued behind the dead one wakes with the death named, not the timeout.
        if (reply.ok === false && reply.dead === true) failSlot(slot, reply.message);
        this.#replies.set(reply.id, reply);
      }
    }
  }

  /**
   * Hand one task to a worker of the pool and return a handle whose `join()` waits for its value.
   *
   * `fn` is sent to the worker as its own source and receives `arg` by value (structured clone),
   * so it must be self-contained — it cannot see bindings from the caller's scope. A
   * `SharedArrayBuffer` in `arg` is shared with the worker, not copied. A submit to a pool that
   * has been shut down is a `shutdown` LockError Result, never a throw.
   */
  submit<A, R>(fn: (arg: A) => R, arg?: A): Result<Job<R>, LockError> {
    if (this.#closed) {
      return lockError("shutdown", "submit: the pool has been shut down");
    }
    if (typeof fn !== "function") {
      return lockError("invalid", "submit: fn is not a function");
    }
    const source = fn.toString();
    try {
      // Parse the closure's source on its own, the way the worker will.
      new Function(`return (${source});`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return lockError("invalid", `submit: the closure is not self-contained (${detail})`);
    }
    const slot = this.#pick();
    if (slot === undefined) {
      return lockError("shutdown", "submit: the pool has no live worker left");
    }

    const id = this.#nextJobId++;
    const done = new Int32Array(new SharedArrayBuffer(4));
    try {
      slot.port.postMessage({ type: "run", id, source, arg, done: done.buffer });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return lockError("invalid", `submit: the argument could not be sent to the worker (${detail})`);
    }
    slot.pending++;
    slot.inflight.add(done);

    const pool = this;
    let joined = false;
    const job: Job<R> = {
      id,
      get joined(): boolean {
        return joined;
      },
      join(timeoutMs: number = DEFAULT_JOIN_TIMEOUT_MS): Result<R, LockError> {
        if (joined) {
          return lockError("already-joined", "join: this task has already been joined");
        }
        joined = true;
        slot.pending = Math.max(0, slot.pending - 1);
        if (Atomics.load(done, 0) === 0 && pool.#closed) {
          return lockError("join-failed", "join: the pool was shut down before this task finished");
        }
        // Wait in short slices, draining the port between them: the done word of a job queued
        // behind a dead worker is only raised once the main side has read the death off the
        // port, which a caller blocked in one long Atomics.wait cannot do.
        const deadline = Date.now() + timeoutMs;
        let status = Atomics.load(done, 0) === 0 ? "timed-out" : "not-equal";
        while (status === "timed-out") {
          const left = deadline - Date.now();
          if (left <= 0) break;
          status = Atomics.wait(done, 0, 0, Math.min(left, JOIN_SLICE_MS));
          pool.#drain(slot);
          if (status === "timed-out" && slot.failure !== undefined) break;
        }
        slot.inflight.delete(done);
        pool.#drain(slot);
        let reply = pool.#replies.get(id);
        // The done flag is stored after the reply is posted, so the reply is already queued; spin
        // a little in case the two cross on the way.
        for (let tries = 0; reply === undefined && status !== "timed-out" && tries < 100; tries++) {
          Atomics.wait(PAUSE, 0, 0, 1);
          pool.#drain(slot);
          reply = pool.#replies.get(id);
        }
        if (reply === undefined) {
          if (status === "timed-out") {
            if (slot.failure !== undefined) return lockError("join-failed", slot.failure);
            return lockError("join-failed", `join: the task did not finish within ${timeoutMs} ms`);
          }
          return lockError(
            "join-failed",
            slot.failure ?? "join: the worker did not report a value",
          );
        }
        pool.#replies.delete(id);
        if (reply.ok) return ok(reply.value as R);
        return lockError("join-failed", reply.message);
      },
    };
    return ok(job);
  }

  /**
   * Stop the workers. Each one is sent a shutdown message and waited on for its exit flag, then
   * terminated as a backstop and its port closed. Idempotent: a second call is an ok Result.
   * A task still in flight joins with a `join-failed` err Result.
   */
  shutdown(): Result<void, LockError> {
    if (this.#closed) return ok(undefined);
    this.#closed = true;
    for (const slot of this.#slots) {
      if (!slot.alive) continue;
      try {
        slot.port.postMessage({ type: "shutdown" });
      } catch {
        // The port is already gone: the terminate below is the backstop.
      }
      Atomics.wait(slot.exit, 0, 0, SHUTDOWN_TIMEOUT_MS);
      slot.alive = false;
      try {
        slot.port.close();
      } catch {
        // Closing a port that is already closed is nothing to report.
      }
      void slot.worker.terminate().catch(() => {});
    }
    return ok(undefined);
  }
}
