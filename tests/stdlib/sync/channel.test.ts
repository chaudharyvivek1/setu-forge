/** WP-5.1.3 acceptance test — channels.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.1 "std.sync", risk high. Branch mission (seed):
 * "The concurrency primitives the runtime needs, implemented over the platform threads of each
 * backend." This package's scope line: "a bounded channel with send and recv." Its acceptance
 * line: "Producer and consumer pass 1000 items."
 * `docs/setu-plan/03-stdlib/sync.md`: "Mutex, channel, atomic, once, barrier" (Purpose); error
 * type LockError; "channel send blocks when full"; "Every function that can fail returns Result,
 * never a panic."
 * `docs/setu-plan/01-language/reference/channels.md`: "Channels are typed, buffered or unbuffered
 * queues with send and recv."; Syntax `let (tx, rx) = channel[int](capacity: 16)` / `tx.send(1)`
 * / `let v = rx.recv()`; "send on a closed channel is an error; recv on a closed channel returns
 * none." Work package: WP-5.1.3.
 *
 * What this test is
 * -----------------
 * `src/stdlib/sync/channel.ts` — the std.sync channel over the JS backend's platform threads: the
 * ring buffer lives in a `SharedArrayBuffer`, so a producer worker thread and a consumer worker
 * thread share one channel. `channel(capacity)` makes a bounded one, `Channel.fromShared(buffer)`
 * re-attaches to the same channel in another thread, and the two halves are `tx` (`send(v)`,
 * `close()`) and `rx` (`recv()`). Every failure is a LockError Result, never a throw.
 *
 * Sections of the test:
 *   1. "channels: producer and consumer pass 1000 items" — the acceptance test: a bounded channel
 *      of capacity 4; a producer worker thread sends items 0..999 and closes, a consumer worker
 *      thread receives until the channel is closed and empty; every item arrives exactly once,
 *      in order, and the count is 1000;
 *   2. "channels: a send on a full channel blocks until a recv frees a slot" — sync.md "channel
 *      send blocks when full": with capacity 1 and one item already in the buffer, a worker's
 *      send does not return; the main thread's recv frees a slot and the send then completes;
 *   3. "channels: recv on a closed channel returns none and a send on a closed channel is a
 *      LockError Result" — channels.md Rules: recv drains the buffer then returns none, send
 *      after close is an err Result with code ELOCK (never a throw), close is idempotent, and a
 *      capacity that is not a positive integer is an `invalid` LockError Result.
 *
 * The worker half of sections 1 and 2 is this same file: the main thread starts `Worker`s on
 * `import.meta.url` with the channel's shared buffer in `workerData`, and the block below runs
 * only when `isMainThread` is false.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

import { Channel, channel } from "../../../src/stdlib/sync/channel.js";

/** How many items the producer sends and the consumer receives (the acceptance line). */
const ITEMS = 1000;
/** The small bounded capacity the acceptance channel is made with. */
const CAPACITY = 4;

/**
 * The bounds of one thread's isolate, the same `thread.ts` gives a spawned thread: without a
 * code range a thread reserves the process's whole address space and the workers do not fit
 * (a worker that cannot reserve its code range dies with "Fatal process OOM").
 */
const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  codeRangeSizeMb: 16,
};

/** What the main thread hands a worker: the channel's shared buffer and what to do with it. */
interface WorkerJob {
  readonly buffer: SharedArrayBuffer;
  readonly role: "producer" | "consumer" | "blocked-sender";
  readonly count: number;
  readonly flags: SharedArrayBuffer | null;
  readonly value: number;
}

/** What a worker reports back: the items it received, or the message of the failure it hit. */
type WorkerReply =
  | { readonly ok: true; readonly items: number[] }
  | { readonly ok: false; readonly message: string };

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(
  result: { readonly tag: "ok"; readonly value: T } | { readonly tag: "err"; readonly error: E },
  what: string,
): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

/** Spin (with Atomics.wait) until `flags[index]` equals `expected`, or `timeoutMs` passes. */
function waitForFlag(flags: Int32Array, index: number, expected: number, timeoutMs: number): boolean {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const seen = Atomics.load(flags, index);
    if (seen === expected) return true;
    const left = deadline - Date.now();
    if (left <= 0) return false;
    Atomics.wait(flags, index, seen, Math.min(left, 25));
  }
}

/** Sleep `ms` milliseconds without spinning the CPU. */
function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Start a worker on this file with `job` and resolve with its one reply. */
function startWorker(job: WorkerJob): { worker: Worker; reply: Promise<WorkerReply> } {
  const worker = new Worker(new URL(import.meta.url), { workerData: job, resourceLimits: WORKER_RESOURCE_LIMITS });
  const reply = new Promise<WorkerReply>((resolve, reject) => {
    worker.once("message", (message: WorkerReply) => resolve(message));
    worker.once("error", reject);
    worker.once("exit", (code) => {
      if (code !== 0) reject(new Error(`worker exited with code ${code}`));
    });
  });
  return { worker, reply };
}

// ---------------------------------------------------------------------------------------------
// The worker half. This block runs only in a Worker started on this file.
// ---------------------------------------------------------------------------------------------
function runWorkerJob(job: WorkerJob): void {
  const fail = (message: string): void => {
    parentPort?.postMessage({ ok: false, message } satisfies WorkerReply);
  };

  const attached = Channel.fromShared<number>(job.buffer);
  if (attached.tag !== "ok") {
    fail(`fromShared: ${attached.error.kind}: ${attached.error.message}`);
    return;
  }
  const shared = attached.value;

  if (job.role === "producer") {
    for (let i = 0; i < job.count; i += 1) {
      const sent = shared.tx.send(i);
      if (sent.tag !== "ok") {
        fail(`send(${i}): ${sent.error.kind}: ${sent.error.message}`);
        return;
      }
    }
    const closed = shared.tx.close();
    if (closed.tag !== "ok") {
      fail(`close: ${closed.error.kind}: ${closed.error.message}`);
      return;
    }
    parentPort?.postMessage({ ok: true, items: [] } satisfies WorkerReply);
    return;
  }

  if (job.role === "consumer") {
    const items: number[] = [];
    for (;;) {
      const received = shared.rx.recv();
      if (received.tag !== "ok") {
        fail(`recv: ${received.error.kind}: ${received.error.message}`);
        return;
      }
      if (received.value.tag === "none") break; // closed and drained
      items.push(received.value.value);
    }
    parentPort?.postMessage({ ok: true, items } satisfies WorkerReply);
    return;
  }

  // "blocked-sender": say we are about to send, send (this blocks while the buffer is full),
  // then say the send returned. flags[0] = about to send, flags[1] = send returned.
  const flags = new Int32Array(job.flags as SharedArrayBuffer);
  Atomics.store(flags, 0, 1);
  Atomics.notify(flags, 0);
  const sent = shared.tx.send(job.value);
  if (sent.tag !== "ok") {
    fail(`send(${job.value}): ${sent.error.kind}: ${sent.error.message}`);
    return;
  }
  Atomics.store(flags, 1, 1);
  Atomics.notify(flags, 1);
  parentPort?.postMessage({ ok: true, items: [] } satisfies WorkerReply);
}

if (!isMainThread) {
  runWorkerJob(workerData as WorkerJob);
}

// ---------------------------------------------------------------------------------------------
// The main-thread half: the three tests.
// ---------------------------------------------------------------------------------------------
if (isMainThread) {
  test("channels: producer and consumer pass 1000 items", { timeout: 120_000 }, async () => {
    const ch = unwrap(channel<number>(CAPACITY), "channel(4)");

    const producer = startWorker({
      buffer: ch.buffer,
      role: "producer",
      count: ITEMS,
      flags: null,
      value: 0,
    });
    const consumer = startWorker({
      buffer: ch.buffer,
      role: "consumer",
      count: ITEMS,
      flags: null,
      value: 0,
    });

    let produced: WorkerReply;
    let consumed: WorkerReply;
    try {
      [produced, consumed] = await Promise.all([producer.reply, consumer.reply]);
    } finally {
      await Promise.all([producer.worker.terminate(), consumer.worker.terminate()]);
    }

    assert.equal(produced.ok, true, produced.ok ? "" : produced.message);
    assert.equal(consumed.ok, true, consumed.ok ? "" : consumed.message);

    const items = consumed.ok ? consumed.items : [];
    // Count: 1000, exact.
    assert.equal(items.length, ITEMS);
    assert.equal(items.length, 1000);
    // Every item exactly once: 1000 distinct values.
    assert.equal(new Set(items).size, ITEMS);
    // In order: 0..999.
    assert.deepEqual(items, Array.from({ length: ITEMS }, (_, i) => i));
  });

  test("channels: a send on a full channel blocks until a recv frees a slot", { timeout: 30_000 }, async () => {
    const ch = unwrap(channel<number>(1), "channel(1)");
    // Capacity 1: this fills the buffer.
    assert.equal(ch.tx.send(100).tag, "ok");

    const flags = new Int32Array(new SharedArrayBuffer(8));
    const sender = startWorker({
      buffer: ch.buffer,
      role: "blocked-sender",
      count: 0,
      flags: flags.buffer,
      value: 200,
    });

    try {
      // The worker is about to call send.
      assert.equal(waitForFlag(flags, 0, 1, 10_000), true, "the worker never reached its send");
      // The buffer is still full, so the send has not returned.
      sleep(60);
      assert.equal(Atomics.load(flags, 1), 0, "send on a full channel returned while the buffer was full");

      // One recv frees a slot; the blocked send then completes.
      const first = unwrap(ch.rx.recv(), "rx.recv()");
      assert.deepEqual(first, { tag: "some", value: 100 });
      assert.equal(waitForFlag(flags, 1, 1, 10_000), true, "the blocked send never returned after a slot was freed");

      const reply = await sender.reply;
      assert.equal(reply.ok, true, reply.ok ? "" : reply.message);

      // FIFO: the item that was already in the buffer came out first, the unblocked one second.
      const second = unwrap(ch.rx.recv(), "rx.recv()");
      assert.deepEqual(second, { tag: "some", value: 200 });
    } finally {
      await sender.worker.terminate();
    }
  });

  test("channels: recv on a closed channel returns none and a send on a closed channel is a LockError Result", () => {
    const ch = unwrap(channel<number>(2), "channel(2)");

    assert.equal(ch.tx.send(7).tag, "ok");
    assert.equal(ch.tx.close().tag, "ok");
    assert.equal(ch.tx.closed, true);
    assert.equal(ch.rx.closed, true);

    // recv drains what was buffered before the close, then returns none.
    assert.deepEqual(unwrap(ch.rx.recv(), "rx.recv()"), { tag: "some", value: 7 });
    assert.deepEqual(unwrap(ch.rx.recv(), "rx.recv()"), { tag: "none" });
    assert.deepEqual(unwrap(ch.rx.recv(), "rx.recv()"), { tag: "none" });

    // send on a closed channel is an err Result with code ELOCK, never a throw.
    let afterClose: ReturnType<typeof ch.tx.send> | undefined;
    assert.doesNotThrow(() => {
      afterClose = ch.tx.send(8);
    });
    assert.equal(afterClose?.tag, "err");
    assert.equal(afterClose?.tag === "err" ? afterClose.error.kind : null, "closed");
    assert.equal(afterClose?.tag === "err" ? afterClose.error.code : null, "ELOCK");

    // close is idempotent.
    assert.equal(ch.tx.close().tag, "ok");
    assert.equal(ch.close().tag, "ok");

    // A capacity that is not a positive integer is an invalid LockError Result, never a throw.
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      let made: ReturnType<typeof channel<number>> | undefined;
      assert.doesNotThrow(() => {
        made = channel<number>(bad);
      });
      assert.equal(made?.tag, "err", `channel(${bad}) should be an err Result`);
      assert.equal(made?.tag === "err" ? made.error.kind : null, "invalid");
      assert.equal(made?.tag === "err" ? made.error.code : null, "ELOCK");
    }

    // A buffer that is not a channel's shared buffer is an invalid LockError Result too.
    const notAChannel = Channel.fromShared<number>(new SharedArrayBuffer(4));
    assert.equal(notAChannel.tag, "err");
    assert.equal(notAChannel.tag === "err" ? notAChannel.error.kind : null, "invalid");
  });
}
