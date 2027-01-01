/** WP-5.1.2 acceptance test — mutex.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.1 "Concurrency primitives", risk high. The branch
 * mission (seed): "The concurrency primitives the runtime needs, implemented over the platform
 * threads of each backend." This package's scope line: "lock and unlock with a guard value." Its
 * acceptance line: "The counter test is exact over 100k increments."
 * `docs/setu-plan/03-stdlib/sync.md`: "Mutex, channel, atomic, once, barrier" (Purpose); error
 * type LockError; "lock is O(1) uncontended"; "Every primitive documents its fairness and memory
 * order"; "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/01-language/reference/mutex.md`: "A mutex guards a value. with takes the lock,
 * runs the closure and releases it even on error." Work package: WP-5.1.2.
 *
 * What this test is
 * -----------------
 * `src/stdlib/sync/mutex.ts` — the std.sync mutex over the JS backend's platform threads: the
 * lock word and the guarded value live in a `SharedArrayBuffer`, so several real worker threads
 * take the same lock. `Mutex.new(v)` makes one, `Mutex.fromShared(buffer)` re-attaches to the
 * same one in another thread, and the handle has `lock()`, `unlock()`, `with(fn)`, `value` and
 * `held`. Every failure is a LockError Result, never a throw.
 *
 * Sections of the test:
 *   1. "mutex: the counter test is exact over 100k increments" — the acceptance test: four
 *      worker threads each take the lock and increment the guarded counter 25 000 times
 *      (`with(x => x + 1)`); after every join the counter is exactly 100000 — a lost update
 *      would show as a smaller number;
 *   2. "mutex with: returns the closure's value and releases the lock on a throw" — the
 *      mutex.md Meaning line: `with(|x| x + 1)` returns the closure's value, the lock is free
 *      again afterwards, and a closure that throws still releases it and comes back as an err
 *      Result (`closure-failed`), never a throw;
 *   3. "mutex lock/unlock: a bad unlock is a LockError Result, never a throw" — unlock of a
 *      mutex this handle does not hold (`not-held`), a double unlock (`double-unlock`) and a
 *      second lock on a handle that already holds it (`already-locked`) are err Results with
 *      code ELOCK, and the lock is still usable afterwards.
 *
 * The worker half of section 1 is this same file: the main thread starts `Worker`s on
 * `import.meta.url` with the shared buffer in `workerData`, and the top-level block below runs
 * only when `isMainThread` is false.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import { Mutex } from "../../../src/stdlib/sync/mutex.js";

/** How many worker threads take the lock in the acceptance test. */
const THREADS = 4;
/** How many increments each worker thread makes: 4 x 25 000 = the 100 000 of the acceptance line. */
const PER_THREAD = 25_000;
const TOTAL = THREADS * PER_THREAD;

/**
 * The bounds of one thread's isolate, the same `thread.ts` gives a spawned thread: without a
 * code range a thread reserves the process's whole address space and four of them do not fit
 * (a worker that cannot reserve its code range dies with "Fatal process OOM").
 */
const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  codeRangeSizeMb: 16,
};

/** What the main thread hands a worker: the shared mutex and how many increments it makes. */
interface WorkerJob {
  readonly buffer: SharedArrayBuffer;
  readonly increments: number;
}

/** What a worker reports back: it finished, or the message of the LockError it hit. */
type WorkerReply = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { readonly tag: "ok"; readonly value: T } | { readonly tag: "err"; readonly error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

// ---------------------------------------------------------------------------------------------
// The worker half. This block runs only in a Worker started on this file: it attaches to the
// main thread's mutex through the shared buffer and increments the guarded counter.
// ---------------------------------------------------------------------------------------------
function runWorkerJob(job: WorkerJob): void {
  const attached = Mutex.fromShared(job.buffer);
  if (attached.tag !== "ok") {
    parentPort?.postMessage({ ok: false, message: `fromShared: ${attached.error.message}` } satisfies WorkerReply);
    return;
  }
  const mutex = attached.value;

  for (let i = 0; i < job.increments; i += 1) {
    // with() is the language form: take the lock, run the closure, release the lock.
    const bumped = mutex.with((value: number) => value + 1);
    if (bumped.tag !== "ok") {
      parentPort?.postMessage({ ok: false, message: `with: ${bumped.error.kind}: ${bumped.error.message}` } satisfies WorkerReply);
      return;
    }
  }

  parentPort?.postMessage({ ok: true } satisfies WorkerReply);
}

if (!isMainThread) {
  runWorkerJob(workerData as WorkerJob);
}

// ---------------------------------------------------------------------------------------------
// The main-thread half: the three tests.
// ---------------------------------------------------------------------------------------------
if (isMainThread) {
  test("mutex: the counter test is exact over 100k increments", { timeout: 120_000 }, async () => {
    const mutex = unwrap(Mutex.new(0), "Mutex.new(0)");

    // Four real OS threads, each holding the same mutex through the same SharedArrayBuffer.
    const workers: Worker[] = [];
    const replies = Promise.all(
      Array.from({ length: THREADS }, () => {
        const worker = new Worker(new URL(import.meta.url), {
          workerData: { buffer: mutex.buffer, increments: PER_THREAD } satisfies WorkerJob,
          resourceLimits: WORKER_RESOURCE_LIMITS,
        });
        workers.push(worker);
        return new Promise<WorkerReply>((resolve, reject) => {
          worker.once("message", (reply: WorkerReply) => resolve(reply));
          worker.once("error", reject);
          worker.once("exit", (code) => {
            if (code !== 0) reject(new Error(`worker exited with code ${code}`));
          });
        });
      }),
    );

    let results: WorkerReply[];
    try {
      results = await replies;
    } finally {
      await Promise.all(workers.map((worker) => worker.terminate()));
    }

    for (const reply of results) {
      assert.equal(reply.ok, true, reply.ok ? "" : reply.message);
    }

    // Exact: a lost update, or a closure that did not store its value back, shows up here.
    assert.equal(mutex.value, TOTAL);
    assert.equal(mutex.value, 100_000);
    assert.equal(mutex.held, false);
  });

  test("mutex with: returns the closure's value and releases the lock on a throw", () => {
    const mutex = unwrap(Mutex.new(10), "Mutex.new(10)");

    // with(|x| x + 1): the closure's value is returned and becomes the guarded value.
    const bumped = mutex.with((value: number) => value + 5);
    assert.equal(bumped.tag, "ok");
    assert.equal(bumped.tag === "ok" ? bumped.value : null, 15);
    assert.equal(mutex.value, 15);
    assert.equal(mutex.held, false);

    // A closure that throws still releases the lock: the failure is an err Result, never a throw.
    let thrown: ReturnType<typeof mutex.with> | undefined;
    assert.doesNotThrow(() => {
      thrown = mutex.with(() => {
        throw new Error("boom inside the closure");
      });
    });
    assert.equal(thrown?.tag, "err");
    assert.equal(thrown?.tag === "err" ? thrown.error.kind : null, "closure-failed");
    assert.equal(thrown?.tag === "err" ? thrown.error.code : null, "ELOCK");
    assert.match(thrown?.tag === "err" ? thrown.error.message : "", /boom inside the closure/);

    // The lock was released and the guarded value did not move.
    assert.equal(mutex.held, false);
    assert.equal(mutex.value, 15);

    // And it is usable again straight away.
    const again = mutex.with((value: number) => value * 2);
    assert.equal(again.tag === "ok" ? again.value : null, 30);
    assert.equal(mutex.value, 30);
    assert.equal(mutex.held, false);
  });

  test("mutex lock/unlock: a bad unlock is a LockError Result, never a throw", () => {
    const mutex = unwrap(Mutex.new(0), "Mutex.new(0)");

    // Unlock of a mutex this handle has never held.
    let neverHeld: ReturnType<typeof mutex.unlock> | undefined;
    assert.doesNotThrow(() => {
      neverHeld = mutex.unlock();
    });
    assert.equal(neverHeld?.tag, "err");
    assert.equal(neverHeld?.tag === "err" ? neverHeld.error.kind : null, "not-held");
    assert.equal(neverHeld?.tag === "err" ? neverHeld.error.code : null, "ELOCK");

    // lock, then unlock, then unlock again: the second unlock is a double unlock.
    assert.equal(mutex.lock().tag, "ok");
    assert.equal(mutex.held, true);
    assert.equal(mutex.unlock().tag, "ok");
    assert.equal(mutex.held, false);

    let twice: ReturnType<typeof mutex.unlock> | undefined;
    assert.doesNotThrow(() => {
      twice = mutex.unlock();
    });
    assert.equal(twice?.tag, "err");
    assert.equal(twice?.tag === "err" ? twice.error.kind : null, "double-unlock");
    assert.equal(twice?.tag === "err" ? twice.error.code : null, "ELOCK");

    // A second lock on a handle that already holds the lock is refused, not a deadlock.
    assert.equal(mutex.lock().tag, "ok");
    let reentered: ReturnType<typeof mutex.lock> | undefined;
    assert.doesNotThrow(() => {
      reentered = mutex.lock();
    });
    assert.equal(reentered?.tag, "err");
    assert.equal(reentered?.tag === "err" ? reentered.error.kind : null, "already-locked");
    assert.equal(mutex.held, true);
    assert.equal(mutex.unlock().tag, "ok");
    assert.equal(mutex.held, false);

    // The failed calls left the lock usable.
    assert.equal(mutex.with((value: number) => value + 1).tag, "ok");
    assert.equal(mutex.value, 1);
  });
}
