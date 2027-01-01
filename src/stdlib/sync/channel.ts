/** Setu Forge — the std.sync channel (WP-5.1.3, "Channels").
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
 * none."; "JS: a queue helper". Work package: WP-5.1.3.
 *
 * What this module is
 * -------------------
 * The std.sync channel over the platform thread of the JS backend — Node's `node:worker_threads`
 * (04-backends/js.md "threads | worker threads"), the same threads WP-5.1.1's `spawn` starts:
 *
 *   channel(capacity)          -> Result<Channel, LockError>   a new bounded channel
 *   Channel.fromShared(buffer) -> Result<Channel, LockError>   the same channel, re-attached
 *   tx.send(v)                 -> Result<void, LockError>      blocks while the buffer is full
 *   rx.recv()                  -> Result<Option<T>, LockError> blocks while the buffer is empty
 *   tx.close() / channel.close() -> Result<void, LockError>    no more sends; recv drains, then none
 *   tx.closed, rx.closed, channel.buffer, channel.capacity     the state a caller needs to share
 *
 * The buffer is a ring of `capacity` int32 slots in one `SharedArrayBuffer` (`channel.buffer`),
 * with a small header in front of it: an internal lock word, the head and tail ring indices, the
 * item count, the closed flag, the capacity and a version word. Another thread attaches to the
 * same channel with `Channel.fromShared(buffer)` — the way `spawn`'s argument carries a
 * SharedArrayBuffer to the worker as a share, not a copy — and the two halves then pass values
 * through the same ring. The 1000-item test in `tests/stdlib/sync/channel.test.ts` runs a
 * producer worker and a consumer worker over one such buffer at capacity 4.
 *
 * The values that cross a channel
 * -------------------------------
 * A slot is an int32 word, so `send` takes an int32 and anything else is an `invalid` LockError
 * Result. That is the JS backend's channel helper (channels.md: "JS: a queue helper") — a shared
 * ring of int32; the language-level typed channel over other types is the compiler's lowering,
 * not this shim.
 *
 * Blocking
 * --------
 * A send on a full channel blocks (sync.md, Cost and effects: "channel send blocks when full")
 * and a recv on an empty, open channel blocks. Blocking is an `Atomics.wait` on the version word
 * in 50 ms slices: every state change — a send, a recv, a close — bumps the version word and
 * `Atomics.notify`s it, so a waiter re-checks the state at once. Nothing blocks while holding
 * the internal lock, so there is no deadlock between a sender and a receiver.
 *
 * The Result
 * ----------
 * The same shape `src/stdlib/sync/mutex.ts` and `src/stdlib/fs/read-at.ts` use:
 * `{ tag: "ok", value }` / `{ tag: "err", error }`. The error type of std.sync is LockError
 * (sync.md, At a glance), `{ kind, code: "ELOCK", message }`:
 *
 *   kind "closed"   send (or close of a new send) on a channel that is already closed
 *   kind "invalid"  a bad argument: a capacity that is not a positive integer, a value that is
 *                   not an int32, a buffer that is not a channel's SharedArrayBuffer
 *
 * Nothing here throws: a send on a closed channel, a bad capacity and a bad value are err
 * Results, never a panic (sync.md, Acceptance checks).
 *
 * Close
 * -----
 * `close()` is idempotent: the first close sets the closed flag and wakes every waiter, a later
 * close is an ok Result. After the close a `recv` still returns what was buffered before it and
 * only then `none` (channels.md: "recv on a closed channel returns none"), and a `send` is a
 * `closed` LockError Result (channels.md: "send on a closed channel is an error").
 *
 * Capacity 0 (an unbuffered rendezvous) is refused as an `invalid` LockError: the plan's
 * channels.md says "buffered or unbuffered" but the package is "a bounded channel" and the brief
 * leaves the rendezvous open, so this package implements the bounded buffer only.
 *
 * Fairness and memory order
 * -------------------------
 * Every word of the header and the ring is touched only with `Atomics` operations, in the
 * default order — sequentially consistent. So a value a sender wrote into a slot is visible to
 * the receiver that takes it, and the count, head and tail agree between threads. The channel is
 * FIFO per channel: items come out in the order they went in, whoever sent them. It is not fair
 * between blocked senders: `notify` wakes them all and they race the internal lock, and the OS
 * scheduler decides who gets there first; no FIFO order between senders and no starvation bound
 * is promised.
 *
 * What is not here
 * ----------------
 * The compiler's channel instructions (`src/sir/instructions.ts` channel_new/channel_send/
 * channel_recv and their lowering) and the concurrency checker (`src/concurrency/check.ts`,
 * WP-069, E6008 "Channel used after close" and E6009 "Channel type mismatch"), the backend emit
 * (WP-5.1.4), `select` and actors (channels.md Related; no package in this schedule), spawn/join
 * (WP-5.1.1), the mutex (WP-5.1.2), the atomics (WP-5.4.x) and the thread pool (WP-5.2.x). No
 * diagnostic code: a bad send is a LockError value.
 */
import type { Result } from "../fs/read-at.js";

/** The one code a LockError carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** Index of the internal short lock word: 0 free, 1 held. */
const LOCK_WORD = 0;
/** Index of the head ring index: where the next recv reads. */
const HEAD_WORD = 1;
/** Index of the tail ring index: where the next send writes. */
const TAIL_WORD = 2;
/** Index of the item count: how many slots hold a value. */
const COUNT_WORD = 3;
/** Index of the closed flag: 0 open, 1 closed. */
const CLOSED_WORD = 4;
/** Index of the capacity, so `Channel.fromShared(buffer)` can read it back. */
const CAPACITY_WORD = 5;
/** Index of the version word: bumped on every state change, what waiters sleep on. */
const VERSION_WORD = 6;
/** How many int32 words the header in front of the ring takes. */
const HEADER_WORDS = 7;
/** How long one `Atomics.wait` on the version word sleeps before the loop re-checks. */
const WAIT_SLICE_MS = 50;
/** The largest capacity a channel may be made with: a million int32 slots (4 MiB). */
const MAX_CAPACITY = 1_000_000;

/** What kind of failure a LockError of std.sync's channel is. */
export type ChannelErrorKind = "closed" | "invalid";

/** The error value of std.sync: what failed and a message. Same shape as `thread.ts`'s LockError. */
export interface LockError {
  readonly kind: ChannelErrorKind;
  readonly code: string;
  readonly message: string;
}

/** The Option shape of the Setu runtime: `{ tag: "some", value }` or `{ tag: "none" }`. */
export type Option<T> = { readonly tag: "some"; readonly value: T } | { readonly tag: "none" };

/** The empty Option, the value `recv()` gives on a closed, drained channel. */
const NONE: Option<never> = Object.freeze({ tag: "none" }) as Option<never>;

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function err(kind: ChannelErrorKind, message: string): Result<never, LockError> {
  return { tag: "err", error: { kind, code: LOCK_CODE, message } };
}

/** Whether `value` is an int32: the one thing a channel slot can hold. */
function isInt32(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647;
}

/**
 * The shared state of a channel: the header words and the ring of `capacity` int32 slots, all in
 * one SharedArrayBuffer. Both halves — and every thread that re-attached with `fromShared` —
 * hold one of these over the same buffer.
 */
class Shared {
  readonly buffer: SharedArrayBuffer;
  readonly words: Int32Array;
  readonly capacity: number;

  constructor(buffer: SharedArrayBuffer, words: Int32Array, capacity: number) {
    this.buffer = buffer;
    this.words = words;
    this.capacity = capacity;
  }

  /** Take the internal short lock. Never held across a wait. */
  lock(): void {
    while (Atomics.compareExchange(this.words, LOCK_WORD, 0, 1) !== 0) {
      Atomics.wait(this.words, LOCK_WORD, 1, WAIT_SLICE_MS);
    }
  }

  /** Release the internal short lock and let one waiter in. */
  unlock(): void {
    Atomics.store(this.words, LOCK_WORD, 0);
    Atomics.notify(this.words, LOCK_WORD, 1);
  }

  /** Bump the version word and wake every waiter, so they re-check the state. Called unlocked. */
  wake(): void {
    Atomics.add(this.words, VERSION_WORD, 1);
    Atomics.notify(this.words, VERSION_WORD);
  }

  /** The current version word: read it before releasing the lock, then wait on that value. */
  version(): number {
    return Atomics.load(this.words, VERSION_WORD);
  }

  /** Sleep until the version word moves away from `seen` (or the slice ends), then return. */
  waitForChange(seen: number): void {
    Atomics.wait(this.words, VERSION_WORD, seen, WAIT_SLICE_MS);
  }

  /** Put `value` in the slot at ring index `slot`. */
  writeSlot(slot: number, value: number): void {
    Atomics.store(this.words, HEADER_WORDS + slot, value);
  }

  /** Take the value out of the slot at ring index `slot`. */
  readSlot(slot: number): number {
    return Atomics.load(this.words, HEADER_WORDS + slot);
  }
}

/** The sending half of a channel: `send(v)` and `close()`. */
export class ChannelSender<T> {
  readonly #shared: Shared;

  constructor(shared: Shared) {
    this.#shared = shared;
  }

  /** The shared buffer, the same value as `channel.buffer`: hand it to another thread. */
  get buffer(): SharedArrayBuffer {
    return this.#shared.buffer;
  }

  /** The bound of the ring: a send blocks while this many items are already buffered. */
  get capacity(): number {
    return this.#shared.capacity;
  }

  /** Whether the channel has been closed. */
  get closed(): boolean {
    return Atomics.load(this.#shared.words, CLOSED_WORD) === 1;
  }

  /**
   * Send `value` into the channel. Blocks while the buffer is full, until a `recv` frees a slot
   * (sync.md: "channel send blocks when full"). A send on a closed channel is a `closed`
   * LockError Result, never a throw; a value that is not an int32 is an `invalid` one.
   */
  send(value: T): Result<void, LockError> {
    if (!isInt32(value)) {
      return err("invalid", `channel send: the value is not an int32 (${String(value)})`);
    }

    const shared = this.#shared;
    for (;;) {
      shared.lock();
      if (Atomics.load(shared.words, CLOSED_WORD) === 1) {
        shared.unlock();
        return err("closed", "channel send: the channel is closed");
      }
      const count = Atomics.load(shared.words, COUNT_WORD);
      if (count < shared.capacity) {
        const tail = Atomics.load(shared.words, TAIL_WORD);
        shared.writeSlot(tail, value);
        Atomics.store(shared.words, TAIL_WORD, (tail + 1) % shared.capacity);
        Atomics.store(shared.words, COUNT_WORD, count + 1);
        shared.unlock();
        shared.wake();
        return ok(undefined);
      }
      // Full: release the lock and sleep on the version word until a recv (or a close) moves it.
      const seen = shared.version();
      shared.unlock();
      shared.waitForChange(seen);
    }
  }

  /** Close the channel. Idempotent: a second close is an ok Result. Wakes every blocked waiter. */
  close(): Result<void, LockError> {
    const shared = this.#shared;
    shared.lock();
    Atomics.store(shared.words, CLOSED_WORD, 1);
    shared.unlock();
    shared.wake();
    return ok(undefined);
  }
}

/** The receiving half of a channel: `recv()`. */
export class ChannelReceiver<T> {
  readonly #shared: Shared;

  constructor(shared: Shared) {
    this.#shared = shared;
  }

  /** The shared buffer, the same value as `channel.buffer`: hand it to another thread. */
  get buffer(): SharedArrayBuffer {
    return this.#shared.buffer;
  }

  /** The bound of the ring. */
  get capacity(): number {
    return this.#shared.capacity;
  }

  /** Whether the channel has been closed. */
  get closed(): boolean {
    return Atomics.load(this.#shared.words, CLOSED_WORD) === 1;
  }

  /**
   * Receive the next value. Blocks while the channel is open and empty; returns `some(value)`
   * when one is buffered, and `none` once the channel is closed and drained (channels.md:
   * "recv on a closed channel returns none").
   */
  recv(): Result<Option<T>, LockError> {
    const shared = this.#shared;
    for (;;) {
      shared.lock();
      const count = Atomics.load(shared.words, COUNT_WORD);
      if (count > 0) {
        const head = Atomics.load(shared.words, HEAD_WORD);
        const value = shared.readSlot(head);
        Atomics.store(shared.words, HEAD_WORD, (head + 1) % shared.capacity);
        Atomics.store(shared.words, COUNT_WORD, count - 1);
        shared.unlock();
        shared.wake();
        return ok({ tag: "some", value: value as T });
      }
      if (Atomics.load(shared.words, CLOSED_WORD) === 1) {
        shared.unlock();
        return ok(NONE as Option<T>);
      }
      // Open and empty: release the lock and sleep on the version word until a send moves it.
      const seen = shared.version();
      shared.unlock();
      shared.waitForChange(seen);
    }
  }
}

/** A channel: its two halves, the shared buffer they run on and its bound. */
export class Channel<T> {
  readonly tx: ChannelSender<T>;
  readonly rx: ChannelReceiver<T>;
  readonly #shared: Shared;

  constructor(shared: Shared) {
    this.#shared = shared;
    this.tx = new ChannelSender<T>(shared);
    this.rx = new ChannelReceiver<T>(shared);
  }

  /** The shared buffer: pass it to another thread, which re-attaches with `Channel.fromShared`. */
  get buffer(): SharedArrayBuffer {
    return this.#shared.buffer;
  }

  /** The bound of the ring. */
  get capacity(): number {
    return this.#shared.capacity;
  }

  /** Whether the channel has been closed. */
  get closed(): boolean {
    return Atomics.load(this.#shared.words, CLOSED_WORD) === 1;
  }

  /** Close the channel: the same as `tx.close()`. Idempotent. */
  close(): Result<void, LockError> {
    return this.tx.close();
  }

  /**
   * Attach to a channel another thread made, from its `SharedArrayBuffer` (the way `spawn`'s
   * argument carries a shared buffer to the worker). A buffer that is not a channel's — not a
   * SharedArrayBuffer, too short, a capacity out of range — is an `invalid` LockError Result.
   */
  static fromShared<T = number>(buffer: unknown): Result<Channel<T>, LockError> {
    if (!(buffer instanceof SharedArrayBuffer)) {
      return err("invalid", "channel fromShared: the buffer is not a SharedArrayBuffer");
    }
    if (buffer.byteLength < HEADER_WORDS * 4 || buffer.byteLength % 4 !== 0) {
      return err("invalid", `channel fromShared: the buffer is ${buffer.byteLength} bytes, shorter than a channel header`);
    }
    const words = new Int32Array(buffer);
    const capacity = Atomics.load(words, CAPACITY_WORD);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
      return err("invalid", `channel fromShared: the buffer's capacity word is ${capacity}, not a channel capacity`);
    }
    if (buffer.byteLength < (HEADER_WORDS + capacity) * 4) {
      return err(
        "invalid",
        `channel fromShared: the buffer is ${buffer.byteLength} bytes, too short for ${capacity} slots`,
      );
    }
    return ok(new Channel<T>(new Shared(buffer, words, capacity)));
  }
}

/**
 * Make a bounded channel of `capacity` int32 slots (channels.md: `channel[int](capacity: 16)`).
 * A capacity that is not an integer between 1 and `MAX_CAPACITY` — 0 included, the unbuffered
 * rendezvous this package does not implement — is an `invalid` LockError Result, never a throw.
 */
export function channel<T = number>(capacity: number): Result<Channel<T>, LockError> {
  if (typeof capacity !== "number" || !Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
    return err(
      "invalid",
      `channel: the capacity is ${String(capacity)}, not an integer between 1 and ${MAX_CAPACITY}`,
    );
  }
  const buffer = new SharedArrayBuffer((HEADER_WORDS + capacity) * 4);
  const words = new Int32Array(buffer);
  Atomics.store(words, CAPACITY_WORD, capacity);
  return ok(new Channel<T>(new Shared(buffer, words, capacity)));
}
