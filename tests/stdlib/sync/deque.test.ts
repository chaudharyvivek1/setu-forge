/** WP-5.2.2 acceptance test — the std.sync work-stealing deque.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. The branch mission
 * (seed): "A pool sized to the physical core count that keeps threads alive between tokens,
 * with a work-stealing queue for uneven rows." This package's scope line (brief,
 * `ops/briefs/WP-5.2.2.md`): `src/stdlib/sync/deque.ts` — a per-thread deque with `push` (own
 * end), `pop` (own end) and `steal` (from another thread's other end). `docs/setu-plan/
 * 03-stdlib/sync.md`: error type LockError, "Every primitive documents its fairness and memory
 * order", "Every function that can fail returns Result, never a panic". `docs/setu-plan/
 * 01-language/reference/parallel-for.md`: "par for runs the iterations in parallel and waits
 * for all of them to finish." Work package: WP-5.2.2.
 *
 * What this test is
 * -----------------
 * The acceptance test is "work stealing: uneven tasks finish in balanced time": four workers
 * each own a deque; worker 0's deque holds 1000 long tasks and workers 1-3 get one short task
 * each; the idle workers steal from the other deques; every task runs exactly once and the
 * per-worker task counts stay within a stated factor (2) of the mean — the slowest worker did
 * not do all 1000.
 *
 * Sections of the test:
 *   1. "work stealing: uneven tasks finish in balanced time" — the acceptance test (metric:
 *      Structures 1): 4 worker threads, 1000 long tasks on one deque, 1 short task on each of
 *      the other three, every task ran exactly once (`ran[i] === 1` for all i), the counts sum
 *      to the task total, and each worker's count is within a factor of 2 of the mean — so the
 *      slowest worker did not do all 1000;
 *   2. "deque: push and pop are the owner's end, steal is the other end" — one thread: push
 *      pushes at the tail, pop takes the most recent value (LIFO), steal takes the oldest
 *      (FIFO), and a steal or a pop from an empty deque is an ok Result holding undefined, not
 *      an error;
 *   3. "deque: a full deque and a bad capacity are LockError Results" — push past the capacity
 *      is a `full` LockError Result, a capacity that is not a power of two is `invalid`, never
 *      a throw;
 *   4. "deque: fromShared re-attaches the same deque in another thread" — the SharedArrayBuffer
 *      a deque carries is the handle another thread attaches to, and both see the same items.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import { WorkStealingDeque } from "../../../src/stdlib/sync/deque.js";

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

/** The per-worker task counts must stay within this factor of the mean (the brief's "balanced"). */
const BALANCE_FACTOR = 2;

/** The worker body: run this worker's own deque to empty, stealing from the others when it is. */
const WORKER_SOURCE = `
const { workerData } = require("node:worker_threads");
(async () => {
  const { WorkStealingDeque } = await import(workerData.moduleUrl);
  const deques = workerData.buffers.map((buffer) => {
    const attached = WorkStealingDeque.fromShared(buffer);
    if (attached.tag !== "ok") throw new Error("attach failed: " + JSON.stringify(attached.error));
    return attached.value;
  });
  const ran = new Int32Array(workerData.ran);
  const taken = new Int32Array(workerData.taken);
  const counts = new Int32Array(workerData.counts);
  const scratch = new Int32Array(new SharedArrayBuffer(4));
  const me = workerData.me;
  const total = workerData.total;
  const longCount = workerData.longCount;
  const taskMs = workerData.taskMs;
  let mine = 0;
  for (;;) {
    let result = deques[me].pop();
    if (result.tag !== "ok") throw new Error("pop failed: " + JSON.stringify(result.error));
    let id = result.value;
    for (let k = 1; k < deques.length && id === undefined; k++) {
      const other = (me + k) % deques.length;
      const stolen = deques[other].steal();
      if (stolen.tag !== "ok") throw new Error("steal failed: " + JSON.stringify(stolen.error));
      id = stolen.value;
    }
    if (id === undefined) {
      if (Atomics.load(taken, 0) >= total) break;
      Atomics.wait(scratch, 0, 0, 1);
      continue;
    }
    Atomics.add(taken, 0, 1);
    Atomics.add(ran, id, 1);
    mine++;
    if (id < longCount) Atomics.wait(scratch, 0, 0, taskMs);
  }
  Atomics.store(counts, me, mine);
})();
`;

/** The module URL a worker imports the deque from — the compiled module this test imports. */
const MODULE_URL = new URL("../../../src/stdlib/sync/deque.js", import.meta.url).href;

/** The bounds of one worker's isolate — the same limits the pool sets (`pool.ts`). */
const WORKER_RESOURCE_LIMITS = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, codeRangeSizeMb: 16 };

test("work stealing: uneven tasks finish in balanced time", async () => {
  const workers = 4;
  const longCount = 1000;
  const shortCount = workers - 1;
  const total = longCount + shortCount;
  const taskMs = 1;

  // Four deques, one per worker. Worker 0's gets the 1000 long tasks; each other deque one
  // short task (id longCount + i).
  const deques = [0, 1, 2, 3].map((i) => unwrap(WorkStealingDeque.new(1024), `deque ${i}`));
  for (let i = 0; i < longCount; i++) unwrap(deques[0]!.push(i), `push ${i}`);
  for (let i = 1; i < workers; i++) unwrap(deques[i]!.push(longCount + i - 1), `push short ${i}`);

  const ran = new Int32Array(new SharedArrayBuffer(4 * total));
  const taken = new Int32Array(new SharedArrayBuffer(4));
  const counts = new Int32Array(new SharedArrayBuffer(4 * workers));
  const buffers = deques.map((d) => d.buffer);

  const started = Date.now();
  const threads = [0, 1, 2, 3].map(
    (me) =>
      new Worker(WORKER_SOURCE, {
        eval: true,
        resourceLimits: WORKER_RESOURCE_LIMITS,
        workerData: { moduleUrl: MODULE_URL, buffers, me, ran: ran.buffer, taken: taken.buffer, counts: counts.buffer, total, longCount, taskMs },
      }),
  );
  const exits = await Promise.all(
    threads.map(
      (thread) =>
        new Promise<number>((resolve, reject) => {
          const timer = setTimeout(() => {
            void thread.terminate();
            reject(new Error("a worker did not finish within 30s"));
          }, 30_000);
          thread.once("exit", (code) => {
            clearTimeout(timer);
            resolve(code);
          });
          thread.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
          });
        }),
    ),
  );
  const elapsed = Date.now() - started;

  for (const code of exits) assert.equal(code, 0, "every worker exits cleanly");

  // Every task ran exactly once — no task lost, none run twice.
  for (let i = 0; i < total; i++) assert.equal(ran[i], 1, `task ${i} ran ${ran[i]} times, expected once`);
  assert.equal(taken[0], total, "every task was taken from a deque exactly once");

  // Per-worker counts sum to the total, and each is within BALANCE_FACTOR of the mean: the
  // slowest worker did not do all 1000.
  const perWorker = Array.from(counts);
  const sum = perWorker.reduce((a, b) => a + b, 0);
  assert.equal(sum, total, "the workers' counts sum to the task total");
  const mean = total / workers;
  for (let w = 0; w < workers; w++) {
    const count = perWorker[w]!;
    assert.ok(
      count <= mean * BALANCE_FACTOR,
      `worker ${w} did ${count} of ${total} tasks, above ${BALANCE_FACTOR} x the mean ${mean} — the stealing did not balance the uneven rows`,
    );
    assert.ok(count >= mean / BALANCE_FACTOR, `worker ${w} did only ${count} of ${total} tasks, below the mean ${mean} / ${BALANCE_FACTOR}`);
  }
  assert.ok(perWorker[0]! < longCount, `the slowest worker did all ${longCount} long tasks; nobody stole`);

  // 1000 one-millisecond tasks over four workers is a fraction of the serial time; a serial run
  // of the same 1000 is at least 1000 ms.
  assert.ok(elapsed < longCount * taskMs, `the uneven run took ${elapsed} ms, no faster than running all ${longCount} tasks serially`);
});

test("deque: push and pop are the owner's end, steal is the other end", () => {
  const deque = unwrap(WorkStealingDeque.new(8), "WorkStealingDeque.new(8)");
  assert.equal(deque.capacity, 8);
  assert.equal(deque.length, 0);

  for (const v of [1, 2, 3]) unwrap(deque.push(v), `push ${v}`);
  assert.equal(deque.length, 3);

  // pop is the owner's end: the most recent value comes back first (LIFO).
  assert.equal(unwrap(deque.pop(), "pop"), 3);
  // steal is the other end: the oldest value comes back first (FIFO).
  assert.equal(unwrap(deque.steal(), "steal"), 1);
  assert.equal(deque.length, 1);
  assert.equal(unwrap(deque.pop(), "pop"), 2);

  // A pop or a steal from an empty deque is a value (undefined), never an error.
  assert.equal(deque.length, 0);
  const popped = deque.pop();
  assert.equal(popped.tag, "ok");
  assert.equal(popped.tag === "ok" ? popped.value : "err", undefined);
  const stolen = deque.steal();
  assert.equal(stolen.tag, "ok");
  assert.equal(stolen.tag === "ok" ? stolen.value : "err", undefined);
});

test("deque: a full deque and a bad capacity are LockError Results", () => {
  const deque = unwrap(WorkStealingDeque.new(4), "WorkStealingDeque.new(4)");
  for (let i = 0; i < 4; i++) unwrap(deque.push(i), `push ${i}`);
  assert.equal(deque.length, 4);

  const overflow = deque.push(99);
  assert.equal(overflow.tag, "err");
  if (overflow.tag === "err") {
    assert.equal(overflow.error.kind, "full");
    assert.equal(overflow.error.code, "ELOCK");
  }
  assert.equal(deque.length, 4, "a refused push leaves the deque as it was");

  for (const bad of [0, -4, 3, 5, 1.5, Number.NaN, 2 ** 21, 2 ** 31, 2 ** 32]) {
    const made = WorkStealingDeque.new(bad as number);
    assert.equal(made.tag, "err", `capacity ${String(bad)} should be refused`);
    if (made.tag === "err") assert.equal(made.error.kind, "invalid");
  }

  // A value that is not an int32 is refused, never wrapped.
  const notInt = deque.steal();
  assert.equal(notInt.tag, "ok");
  const badValue = deque.push(1.5);
  assert.equal(badValue.tag, "err");
  if (badValue.tag === "err") assert.equal(badValue.error.kind, "invalid");
});

test("deque: the head and tail counters wrap as int32 without losing a task", () => {
  // head = tail = 2^31 - 3: three pushes reach the int32 wrap.
  const deque = unwrap(WorkStealingDeque.new(4), "WorkStealingDeque.new(4)");
  const words = new Int32Array(deque.buffer);
  Atomics.store(words, 0, 2147483645); // head
  Atomics.store(words, 1, 2147483645); // tail

  for (const v of [10, 20, 30, 40]) unwrap(deque.push(v), `push ${v}`);
  assert.equal(deque.length, 4, "the wrap does not make a full deque look empty");
  const overflow = deque.push(50);
  assert.equal(overflow.tag, "err");
  if (overflow.tag === "err") assert.equal(overflow.error.kind, "full");

  assert.equal(unwrap(deque.steal(), "steal"), 10);
  assert.equal(unwrap(deque.steal(), "steal"), 20);
  assert.equal(unwrap(deque.steal(), "steal"), 30);
  assert.equal(unwrap(deque.pop(), "pop"), 40);
  assert.equal(deque.length, 0);
  assert.equal(deque.empty, true);
});

test("deque: fromShared re-attaches the same deque in another thread", () => {
  const owner = unwrap(WorkStealingDeque.new(16), "WorkStealingDeque.new(16)");
  unwrap(owner.push(7), "push 7");
  unwrap(owner.push(8), "push 8");

  const other = unwrap(WorkStealingDeque.fromShared(owner.buffer), "fromShared");
  assert.equal(other.capacity, 16);
  assert.equal(other.length, 2);
  // The other handle steals from the far end of the same deque the owner pushed to.
  assert.equal(unwrap(other.steal(), "steal"), 7);
  assert.equal(owner.length, 1);
  assert.equal(unwrap(owner.pop(), "pop"), 8);

  // A buffer that is not a deque is an `invalid` LockError Result, not a throw.
  for (const bytes of [8, 17, 18, 19, 21]) {
    const notADeque = WorkStealingDeque.fromShared(new SharedArrayBuffer(bytes));
    assert.equal(notADeque.tag, "err", `${bytes} bytes should be refused`);
    if (notADeque.tag === "err") assert.equal(notADeque.error.kind, "invalid");
  }
});
