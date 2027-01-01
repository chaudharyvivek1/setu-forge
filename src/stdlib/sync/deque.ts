/** Setu Forge — the std.sync work-stealing deque (WP-5.2.2, "Work-stealing queue").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. Branch mission
 * (seed): "A pool sized to the physical core count that keeps threads alive between tokens,
 * with a work-stealing queue for uneven rows." This package's brief
 * (`ops/briefs/WP-5.2.2.md`): `src/stdlib/sync/deque.ts` — a per-thread deque with `push`
 * (own end), `pop` (own end) and `steal` (from another thread's other end).
 * `docs/setu-plan/03-stdlib/sync.md`: error type LockError, "Every primitive documents its
 * fairness and memory order", "Every function that can fail returns Result, never a panic",
 * "Every stable backend provides this module; the shim is listed in 04-backends."
 * `docs/setu-plan/01-language/reference/parallel-for.md`: "par for runs the iterations in
 * parallel and waits for all of them to finish."; "The body may only write to distinct
 * indices; a shared write is rejected (E6021)." `docs/setu-plan/04-backends/js.md`:
 * "| threads | worker threads |". Work package: WP-5.2.2.
 *
 * What this module is
 * -------------------
 * One worker's end of a work-stealing queue: a deque of int32 task ids in shared memory
 * (`SharedArrayBuffer`, the same share `WP-5.1.2`'s mutex and `WP-5.1.3`'s channel use), so
 * another worker thread can attach to it and take work from the far end while the owner takes
 * work from its own end:
 *
 *   WorkStealingDeque.new(capacity?)        -> Result<WorkStealingDeque, LockError>  a new deque
 *   WorkStealingDeque.fromShared(buffer)    -> Result<WorkStealingDeque, LockError>  re-attach it
 *   deque.push(value)                       -> Result<void, LockError>   the owner's end (tail)
 *   deque.pop()                             -> Result<number | undefined, LockError>  the owner's
 *                                                                       end (tail), LIFO
 *   deque.steal()                           -> Result<number | undefined, LockError>  the far end
 *                                                                       (head), FIFO
 *   deque.length, deque.capacity, deque.buffer, deque.empty                the state
 *
 * The owner pushes and pops at the tail; a thief steals at the head. `steal()` is called on
 * *another* worker's handle — that is the whole of stealing: worker B holds the deque handle
 * of worker A (attached from A's `buffer`) and calls `steal()` on it while A calls `pop()` on
 * its own. A pop or a steal from an empty deque is an ok Result holding `undefined`, never an
 * error — "a steal from an empty deque is a value (empty/None)" (brief, Diagnostics).
 *
 * Layout
 * ------
 * One `SharedArrayBuffer` of `(4 + capacity) * 4` bytes, viewed as an `Int32Array`:
 *
 *   word 0   head   the far end — the next index a steal takes (an int32 counter: wraps at 2^31)
 *   word 1   tail   the owner's end — the next index a push writes (an int32 counter)
 *   word 2   lock   0 free, 1 held
 *   word 3   capacity, a power of two
 *   word 4.. the ring, `capacity` int32 slots; the slot of index i is `4 + (i & (capacity - 1))`
 *
 * head and tail are counters, not ring positions, so "empty" is `head === tail` and
 * "full" is `((tail - head) >>> 0) === capacity` with no ambiguity between the two. Both
 * counters are int32 words and wrap at 2^31; the difference is always read as an unsigned
 * 32-bit difference (`(tail - head) >>> 0`), which is correct across the wrap, and the slot
 * index `i & (capacity - 1)` is unaffected by it.
 *
 * Fairness and memory order
 * -------------------------
 * Every deque operation (push, pop, steal) takes the deque's one lock word with an
 * `Atomics.compareExchange(0 -> 1)` and releases it with `Atomics.store(0)` plus
 * `Atomics.notify`; a contended operation `Atomics.wait`s on the lock word rather than
 * spinning. All of it is sequentially consistent (the default order of the Atomics calls), so
 * a value pushed before the unlock is visible to the thread that steals it after its own lock,
 * and every task id is taken by exactly one thread. Stealing is therefore mutex-protected,
 * not lock-free — the brief leaves that open, and the mutex WP-5.1.2 provides is the
 * simplest correct choice at this size. Fairness: the lock is taken in arrival order by the
 * OS's futex queue, but the module promises no starvation bound between the owner and a
 * thief — the owner's `pop` and a thief's `steal` contend on the same lock word and either may
 * win; the owner is given no priority. The deque is fixed-size: a push on a full deque is a
 * `full` LockError Result, never a resize and never a block.
 *
 * The Result
 * ----------
 * The same shape `src/stdlib/sync/pool.ts`, `thread.ts` and `mutex.ts` use:
 * `{ tag: "ok", value }` / `{ tag: "err", error }`. The error type of std.sync is LockError
 * (sync.md, At a glance), `{ kind, code: "ELOCK", message }`:
 *
 *   kind "invalid"  a capacity that is not a power of two, a buffer that is not a deque, a
 *                   value that is not an int32
 *   kind "full"     a push on a deque that already holds `capacity` values
 *
 * Nothing here throws: a bad capacity, a bad buffer, a full deque and a non-int32 value are
 * err Results, never a panic (sync.md, Acceptance checks).
 *
 * What is not here
 * ----------------
 * The pool and its `submit`/`shutdown` (WP-5.2.1, `src/stdlib/sync/pool.ts` — this package
 * does not change its public shape), the physical-core default size (WP-5.2.3), the
 * thread-count setting (WP-5.2.4), the WP-5.1.x primitives, the compiler-side concurrency
 * checker `src/concurrency/check.ts` (WP-069) and `stringPool` in `src/backend/wasm/emit.ts`
 * — all unrelated. A target with "| threads | no |" (lua.md, php.md) is a backend-shim
 * question, not this module's: no diagnostic code is added here.
 */
import type { Result } from "../fs/read-at.js";

/** The one code a LockError carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** The default capacity: a power of two, large enough for a row of a thousand tasks. */
export const DEFAULT_DEQUE_CAPACITY = 1024;

/** The largest capacity a deque may be given: 2^20 slots (4 MiB). A larger capacity is an `invalid` Result. */
export const MAX_DEQUE_CAPACITY = 1 << 20;

/** The header words before the ring: head, tail, lock, capacity. */
export const DEQUE_HEADER_WORDS = 4;

/** The word offsets inside the header. */
const HEAD_WORD = 0;
const TAIL_WORD = 1;
const LOCK_WORD = 2;
const CAPACITY_WORD = 3;

/** What kind of failure a LockError of the deque is. */
export type DequeErrorKind = "invalid" | "full";

/** The error value of std.sync: what failed and a message. Same shape as `pool.ts`'s LockError. */
export interface LockError {
  readonly kind: DequeErrorKind;
  readonly code: string;
  readonly message: string;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function lockError(kind: DequeErrorKind, message: string): Result<never, LockError> {
  return { tag: "err", error: { kind, code: LOCK_CODE, message } };
}

/** True when `n` is a positive power of two. */
function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}

/**
 * Take the deque's one lock word. Uncontended this is a single compareExchange; contended it
 * waits on the word (Atomics.wait, up to 1 ms at a time) until the holder notifies it.
 */
function acquire(words: Int32Array): void {
  while (Atomics.compareExchange(words, LOCK_WORD, 0, 1) !== 0) {
    Atomics.wait(words, LOCK_WORD, 1, 1);
  }
}

/** Release the lock word and wake one waiter. */
function release(words: Int32Array): void {
  Atomics.store(words, LOCK_WORD, 0);
  Atomics.notify(words, LOCK_WORD, 1);
}

/**
 * One worker's deque of int32 task ids in shared memory: the owner pushes and pops at the tail,
 * another thread steals at the head. Construct it with `WorkStealingDeque.new(capacity)` or
 * re-attach an existing one with `WorkStealingDeque.fromShared(buffer)`.
 */
export class WorkStealingDeque {
  /** The shared state: head, tail, lock, capacity, then the ring. */
  readonly buffer: SharedArrayBuffer;

  /** How many values the deque can hold. */
  readonly capacity: number;

  private readonly words: Int32Array;
  private readonly mask: number;

  private constructor(buffer: SharedArrayBuffer, capacity: number) {
    this.buffer = buffer;
    this.capacity = capacity;
    this.words = new Int32Array(buffer);
    this.mask = capacity - 1;
  }

  /**
   * A new, empty deque of `capacity` int32 slots. `capacity` must be a positive power of two,
   * at most `MAX_DEQUE_CAPACITY` (default `DEFAULT_DEQUE_CAPACITY`); anything else is an
   * `invalid` LockError Result.
   */
  static new(capacity: number = DEFAULT_DEQUE_CAPACITY): Result<WorkStealingDeque, LockError> {
    if (!isPowerOfTwo(capacity)) {
      return lockError("invalid", `deque capacity must be a positive power of two, got ${String(capacity)}`);
    }
    if (capacity > MAX_DEQUE_CAPACITY) {
      return lockError("invalid", `deque capacity is at most ${MAX_DEQUE_CAPACITY}, got ${capacity}`);
    }
    const bytes = (DEQUE_HEADER_WORDS + capacity) * 4;
    const buffer = new SharedArrayBuffer(bytes);
    const words = new Int32Array(buffer);
    Atomics.store(words, HEAD_WORD, 0);
    Atomics.store(words, TAIL_WORD, 0);
    Atomics.store(words, LOCK_WORD, 0);
    Atomics.store(words, CAPACITY_WORD, capacity);
    return ok(new WorkStealingDeque(buffer, capacity));
  }

  /**
   * Attach to an existing deque in another thread: the same `buffer` a `new` deque carries,
   * sent to a worker as a share (structured clone of a SharedArrayBuffer shares, it does not
   * copy). A buffer that is too short, whose byte length is not a whole number of 4-byte
   * words, or whose capacity word is not a power of two, is an `invalid` LockError Result.
   */
  static fromShared(buffer: SharedArrayBuffer): Result<WorkStealingDeque, LockError> {
    if (!(buffer instanceof SharedArrayBuffer)) {
      return lockError("invalid", "fromShared expects a SharedArrayBuffer");
    }
    if (buffer.byteLength < DEQUE_HEADER_WORDS * 4) {
      return lockError("invalid", `a deque buffer is at least ${DEQUE_HEADER_WORDS * 4} bytes, got ${buffer.byteLength}`);
    }
    if (buffer.byteLength % 4 !== 0) {
      return lockError("invalid", `a deque buffer is a whole number of 4-byte words, got ${buffer.byteLength} bytes`);
    }
    const words = new Int32Array(buffer);
    const capacity = Atomics.load(words, CAPACITY_WORD);
    if (!isPowerOfTwo(capacity)) {
      return lockError("invalid", `deque capacity must be a positive power of two, got ${String(capacity)}`);
    }
    if (capacity > MAX_DEQUE_CAPACITY) {
      return lockError("invalid", `deque capacity is at most ${MAX_DEQUE_CAPACITY}, got ${capacity}`);
    }
    if (buffer.byteLength !== (DEQUE_HEADER_WORDS + capacity) * 4) {
      return lockError("invalid", `deque buffer is ${buffer.byteLength} bytes, expected ${(DEQUE_HEADER_WORDS + capacity) * 4}`);
    }
    return ok(new WorkStealingDeque(buffer, capacity));
  }

  /** How many values the deque holds right now (a snapshot: another thread may change it at once). */
  get length(): number {
    return (Atomics.load(this.words, TAIL_WORD) - Atomics.load(this.words, HEAD_WORD)) >>> 0;
  }

  /** True when the deque holds nothing right now. */
  get empty(): boolean {
    return this.length === 0;
  }

  /**
   * Push a task id at the owner's end (the tail). A full deque is a `full` LockError Result and
   * leaves the deque as it was; a value that is not an int32 is an `invalid` LockError Result.
   */
  push(value: number): Result<void, LockError> {
    if (!Number.isInteger(value) || value < -2147483648 || value > 2147483647) {
      return lockError("invalid", `a deque holds int32 values, got ${String(value)}`);
    }
    acquire(this.words);
    try {
      const head = Atomics.load(this.words, HEAD_WORD);
      const tail = Atomics.load(this.words, TAIL_WORD);
      if (((tail - head) >>> 0) >= this.capacity) {
        return lockError("full", `the deque holds ${this.capacity} values already; a push on a full deque is refused`);
      }
      Atomics.store(this.words, DEQUE_HEADER_WORDS + (tail & this.mask), value);
      Atomics.store(this.words, TAIL_WORD, tail + 1);
      return ok(undefined);
    } finally {
      release(this.words);
    }
  }

  /**
   * Take a task id from the owner's end (the tail) — the most recently pushed value (LIFO).
   * An empty deque is an ok Result holding `undefined`, not an error.
   */
  pop(): Result<number | undefined, LockError> {
    acquire(this.words);
    try {
      const head = Atomics.load(this.words, HEAD_WORD);
      const tail = Atomics.load(this.words, TAIL_WORD);
      if (tail === head) return ok(undefined);
      const next = tail - 1;
      const value = Atomics.load(this.words, DEQUE_HEADER_WORDS + (next & this.mask));
      Atomics.store(this.words, TAIL_WORD, next);
      return ok(value);
    } finally {
      release(this.words);
    }
  }

  /**
   * Steal a task id from the far end (the head) — the oldest value (FIFO). This is the call a
   * thief makes on another worker's deque; the owner's `pop` takes from the other end, so the
   * two meet in the middle of an uneven queue. An empty deque is an ok Result holding
   * `undefined`, not an error.
   */
  steal(): Result<number | undefined, LockError> {
    acquire(this.words);
    try {
      const head = Atomics.load(this.words, HEAD_WORD);
      const tail = Atomics.load(this.words, TAIL_WORD);
      if (tail === head) return ok(undefined);
      const value = Atomics.load(this.words, DEQUE_HEADER_WORDS + (head & this.mask));
      Atomics.store(this.words, HEAD_WORD, head + 1);
      return ok(value);
    } finally {
      release(this.words);
    }
  }
}
