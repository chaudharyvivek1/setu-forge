/** Setu Forge — the std.sync mutex (WP-5.1.2, "Mutex").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.1 "Concurrency primitives", risk high. Branch
 * mission (seed): "The concurrency primitives the runtime needs, implemented over the platform
 * threads of each backend." This package's scope line: "lock and unlock with a guard value."
 * Its acceptance line: "The counter test is exact over 100k increments."
 * `docs/setu-plan/03-stdlib/sync.md`: "Mutex, channel, atomic, once, barrier" (Purpose); error
 * type LockError; "lock is O(1) uncontended"; "Every primitive documents its fairness and memory
 * order"; "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/01-language/reference/mutex.md`: "A mutex guards a value. with takes the lock,
 * runs the closure and releases it even on error."; Syntax `let m = Mutex.new(0)` /
 * `let v = m.with(|x| x + 1)`; "Python: threading.Lock; Java: ReentrantLock; JS: a
 * single-threaded no-op; Go: sync.Mutex." Work package: WP-5.1.2.
 *
 * What this module is
 * -------------------
 * The std.sync mutex over the platform thread of the JS backend — Node's
 * `node:worker_threads` (04-backends/js.md "threads | worker threads"), the same threads
 * WP-5.1.1's `spawn` starts:
 *
 *   Mutex.new(value)          -> Result<Mutex, LockError>   a new mutex guarding `value`
 *   Mutex.fromShared(buffer)  -> Result<Mutex, LockError>   the same mutex, re-attached
 *   mutex.lock()              -> Result<void, LockError>    take the lock
 *   mutex.unlock()            -> Result<void, LockError>    release it
 *   mutex.with(fn)            -> Result<R, LockError>       lock, fn(value), release
 *   mutex.value, mutex.held, mutex.buffer                   the guard, whether this handle
 *                                                           holds the lock, the shared state
 *
 * The guarded value is an int32 held in shared memory, and the lock word sits beside it, both
 * in one `SharedArrayBuffer` of 8 bytes (`mutex.buffer`). That is what makes the mutex a
 * mutex: another thread attaches to the same buffer with `Mutex.fromShared(buffer)` — the way
 * `spawn`'s argument carries a `SharedArrayBuffer` to the worker as a share, not a copy — and
 * the two contend on the same lock word. The counter test in
 * `tests/stdlib/sync/mutex.test.ts` runs four worker threads over one such buffer.
 *
 * The lock word is 0 (free) or 1 (held). lock() is one `Atomics.compareExchange(0 -> 1)` when
 * uncontended, so it is O(1) uncontended (sync.md, Cost and effects); when contended it
 * `Atomics.wait`s on the word and is woken by unlock()'s `Atomics.notify`.
 *
 * A mutex is not reentrant
 * ------------------------
 * mutex.md does not say whether the mutex is reentrant; Python's `threading.Lock` (the first
 * target in its lowering list) is not, so this one is not: a second `lock()` on a handle that
 * already holds the lock is an `already-locked` LockError Result rather than a deadlock.
 *
 * `with`
 * ------
 * `with(fn)` takes the lock, calls `fn(value)` with the guarded value and releases the lock
 * again — on success, on a throw, and on a return that is not an int32. The closure's return
 * value becomes the new guarded value and is returned in the Result: that is mutex.md's
 * `m.with(|x| x + 1)`, where the guarded value moves on by one.
 *
 * The Result
 * ----------
 * The same shape `src/stdlib/fs/read-at.ts` and `src/stdlib/sync/thread.ts` use:
 * `{ tag: "ok", value }` / `{ tag: "err", error }`. The error type of std.sync is LockError
 * (sync.md, At a glance), `{ kind, code: "ELOCK", message }`:
 *
 *   kind "not-held"       unlock on a handle that does not hold the lock
 *   kind "double-unlock"  a second unlock after this handle already released the lock
 *   kind "already-locked" lock on a handle that already holds it (the mutex is not reentrant)
 *   kind "closure-failed" the closure `with` ran threw; the lock was released
 *   kind "invalid"        a bad argument: an initial value that is not an int32, a buffer that
 *                         is not a SharedArrayBuffer of at least 8 bytes, a `with` closure that
 *                         is not a function or returned something that is not an int32
 *
 * Nothing here throws: a bad unlock, a closure that throws and a bad argument are err Results,
 * never a panic (sync.md, Acceptance checks).
 *
 * Fairness and memory order
 * -------------------------
 * Every operation on the lock word and on the guard is an `Atomics` operation on an int32 in
 * shared memory with the default order — sequentially consistent. So lock/unlock and the
 * guarded value are happens-before edges: what a thread wrote under the lock is visible to the
 * next holder after it takes the lock, and nothing is reordered across them. The lock is not
 * fair: unlock notifies one waiter, which then races the fresh lockers on the compareExchange,
 * and the OS scheduler decides who gets there first; this module promises no FIFO order and no
 * starvation bound.
 *
 * What is not here
 * ----------------
 * Channels (WP-5.1.3), the backend emit of a mutex per target (WP-5.1.4 — js.md's
 * "single-threaded no-op" is that lowering, not this runtime shim), the atomics (WP-5.4.x), the
 * language `Mutex.new` / `with` syntax and the lock-order declaration with its E6010 cycle check
 * (`src/concurrency/check.ts`, WP-069 — a compiler diagnostic, not this module), Once and
 * Barrier (named in sync.md, no package in this schedule), the thread pool (WP-5.2.x). No
 * diagnostic code: a bad lock or unlock is a LockError value.
 */
import type { Result } from "../fs/read-at.js";

/** The one code a LockError carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** Index of the lock word in the shared int32 words: 0 free, 1 held. */
const LOCK_WORD = 0;
/** Index of the guarded value. */
const VALUE_WORD = 1;
/** The shared state: the lock word and the guarded value, 4 bytes each. */
const SHARED_BYTES = 8;
/** How long one `Atomics.wait` on the lock word sleeps before the loop retries the lock. */
const WAIT_SLICE_MS = 100;

/** What kind of failure a LockError of std.sync's mutex is. */
export type MutexErrorKind =
  | "not-held"
  | "double-unlock"
  | "already-locked"
  | "closure-failed"
  | "invalid";

/** The error value of std.sync: what failed and a message. Same shape as `thread.ts`'s LockError. */
export interface LockError {
  readonly kind: MutexErrorKind;
  readonly code: string;
  readonly message: string;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function lockError(kind: MutexErrorKind, message: string): Result<never, LockError> {
  return { tag: "err", error: { kind, code: LOCK_CODE, message } };
}

/** True when `value` is an int32, the only thing the guarded slot in shared memory can hold. */
function isInt32(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
}

/**
 * A mutex guarding one int32 value: a lock word and the guarded value in shared memory.
 *
 * Handles that attach to the same `SharedArrayBuffer` (`Mutex.new` in one thread,
 * `Mutex.fromShared` in another) contend on the same lock word. `held` is per handle: it is
 * this handle's own record that it holds the lock.
 */
export class Mutex {
  /** The lock word and the guarded value. */
  readonly #words: Int32Array;
  readonly #buffer: SharedArrayBuffer;
  /** Whether this handle holds the lock. */
  #held = false;
  /** Whether this handle has ever held the lock, to tell a double unlock from a never-held one. */
  #heldBefore = false;

  private constructor(buffer: SharedArrayBuffer, words: Int32Array) {
    this.#buffer = buffer;
    this.#words = words;
  }

  /** A new mutex guarding `initial` (an int32, 0 by default). */
  static new(initial: number = 0): Result<Mutex, LockError> {
    if (!isInt32(initial)) {
      return lockError("invalid", `Mutex.new: the guarded value must be an int32, got ${String(initial)}`);
    }
    const buffer = new SharedArrayBuffer(SHARED_BYTES);
    const words = new Int32Array(buffer);
    Atomics.store(words, LOCK_WORD, 0);
    Atomics.store(words, VALUE_WORD, initial);
    return ok(new Mutex(buffer, words));
  }

  /** The mutex `buffer` holds, for a thread that received the buffer (`spawn`'s argument). */
  static fromShared(buffer: SharedArrayBuffer): Result<Mutex, LockError> {
    if (!(buffer instanceof SharedArrayBuffer) || buffer.byteLength < SHARED_BYTES) {
      return lockError(
        "invalid",
        `Mutex.fromShared: expected a SharedArrayBuffer of at least ${SHARED_BYTES} bytes`,
      );
    }
    return ok(new Mutex(buffer, new Int32Array(buffer, 0, SHARED_BYTES / 4)));
  }

  /** The shared state: the lock word and the guarded value, to hand to another thread. */
  get buffer(): SharedArrayBuffer {
    return this.#buffer;
  }

  /** The guarded value. A snapshot; only a lock holder may rely on it not changing under it. */
  get value(): number {
    return Atomics.load(this.#words, VALUE_WORD);
  }

  /** True while this handle holds the lock. */
  get held(): boolean {
    return this.#held;
  }

  /**
   * Take the lock. Blocks while another thread holds it; O(1) when uncontended.
   * A second lock on a handle that already holds the lock is an `already-locked` err Result —
   * the mutex is not reentrant.
   */
  lock(): Result<void, LockError> {
    if (this.#held) {
      return lockError("already-locked", "lock: this handle already holds the lock (a mutex is not reentrant)");
    }
    while (Atomics.compareExchange(this.#words, LOCK_WORD, 0, 1) !== 0) {
      // Held by another thread: sleep until unlock() notifies the word (or the slice runs out)
      // and try again. The wait returns at once if the word is already 0.
      Atomics.wait(this.#words, LOCK_WORD, 1, WAIT_SLICE_MS);
    }
    this.#held = true;
    this.#heldBefore = true;
    return ok(undefined);
  }

  /**
   * Release the lock and wake one waiter.
   * Unlock on a handle that does not hold the lock is a `not-held` err Result, and a second
   * unlock after this handle already released it is `double-unlock` — never a throw.
   */
  unlock(): Result<void, LockError> {
    if (!this.#held) {
      return this.#heldBefore
        ? lockError("double-unlock", "unlock: this handle has already released the lock")
        : lockError("not-held", "unlock: this handle does not hold the lock");
    }
    this.#held = false;
    if (Atomics.compareExchange(this.#words, LOCK_WORD, 1, 0) !== 1) {
      // The word was not held: another thread released a lock it did not take. Nothing to wake.
      return lockError("not-held", "unlock: the lock word was not held");
    }
    Atomics.notify(this.#words, LOCK_WORD, 1);
    return ok(undefined);
  }

  /**
   * Take the lock, run `fn(value)`, release the lock — even when `fn` throws.
   * The closure's return value becomes the guarded value and is returned in the Result
   * (mutex.md: `m.with(|x| x + 1)`). A closure that throws is a `closure-failed` err Result;
   * one that returns something other than an int32 is `invalid`, the guard unchanged.
   */
  with<R>(fn: (value: number) => R): Result<R, LockError> {
    if (typeof fn !== "function") {
      return lockError("invalid", "with: the closure is not a function");
    }
    const locked = this.lock();
    if (locked.tag === "err") return locked;

    let produced: R;
    try {
      produced = fn(Atomics.load(this.#words, VALUE_WORD));
    } catch (error) {
      this.unlock();
      const detail = error instanceof Error ? error.message : String(error);
      return lockError("closure-failed", `with: the closure threw (${detail})`);
    }

    if (!isInt32(produced)) {
      this.unlock();
      return lockError(
        "invalid",
        `with: the closure must return the new guarded value, an int32, got ${String(produced)}`,
      );
    }
    Atomics.store(this.#words, VALUE_WORD, produced);
    this.unlock();
    return ok(produced);
  }
}
