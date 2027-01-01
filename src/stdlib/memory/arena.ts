/** Setu Forge — the std.memory bump arena (WP-4.1.2, "Arena").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.1 std.memory" (WP-4.1.1 - WP-4.1.4), "Medium = allocator,
 * atomics, determinism." The package's scope line: "A bump arena with a reset." Its acceptance
 * line: "Reset frees everything in one call." `src/backend/wasm/runtime.ts` (`$__setu_alloc`):
 * "the bump allocator: no free, every allocation is 8-byte aligned".
 * Work package: WP-4.1.2.
 *
 * What this module is
 * -------------------
 * The arena the branch is named for: one fixed buffer, one bump pointer, two calls.
 *
 *   alloc(size)  -> ptr    the next block: the bump pointer moves past `size` bytes
 *   reset()      -> void   the bump pointer goes back to the start; every block is dead
 *
 * There is no `free`: an arena releases its whole buffer in one `reset()`, which is the point of
 * it ("Reset frees everything in one call."). Weights and scratch buffers are allocated once,
 * used, and dropped together. A pointer is the offset of the block in the arena buffer, so a
 * pointer is a plain `number` and the buffer is a `Uint8Array`. Bytes `0 .. 7` are reserved so
 * that `NULL_POINTER` (0) is never a live pointer.
 *
 * The model
 * ---------
 *   Arena      — a `Uint8Array` of `capacity` bytes fixed at construction, the bump pointer
 *                `top` (where the next block starts, `ARENA_ALIGNMENT` when the arena is empty),
 *                and the set of offsets handed out since the last reset. Every block is
 *                `ARENA_ALIGNMENT` (8) bytes aligned, as the wasm shim's allocator is; an
 *                alignment argument is WP-4.1.3, not here.
 *   reset()    — `top` goes back to the start and the live set is emptied: the live count and the
 *                used bytes are 0 and every pointer handed out before the reset is dead. The next
 *                `alloc` therefore lands at the same offset the first allocation did. A reset on
 *                an empty arena is a no-op, and a second reset changes nothing.
 *   Exhaustion — the buffer is fixed: an allocation that does not fit is refused and the bump
 *                pointer does not move. `reset()` is the way memory comes back.
 *
 * Errors
 * ------
 * There is no diagnostic code for an arena in the plan (the 320-code catalogue has none), so a
 * refused call throws a `RangeError` with a message and leaves the arena unchanged: a size that
 * is not a positive integer, an allocation past the end of the buffer ("out of memory"), and a
 * read or write past the end of the block or at an offset inside no live block.
 *
 * Determinism and purity
 * ----------------------
 * No I/O, no clock, no randomness, no global state: the same sequence of calls on a fresh arena
 * gives the same offsets. A frozen option object is read and never modified. One exception: the
 * copy counter (WP-4.5.4, `copy-count.ts`) — `read` records one copy into it. It holds no bytes
 * and no pointers, and every other call is pure.
 *
 * What is not here
 * ----------------
 * The allocator interface and its free/realloc (WP-4.1.1, `src/stdlib/memory/allocator.ts`),
 * aligned allocation (WP-4.1.3), the leak check in tests (WP-4.1.4), the typed store in
 * `src/runtime/memory-store.ts` (WP-082), and the wasm and zig runtime shims' own bump
 * allocators, which this package does not replace. Nothing in the compiler calls this module yet.
 */

import { recordCopy } from "./copy-count.js";

/** The null pointer: never a live block. Bytes `0 .. 7` of the arena are reserved for it. */
export const NULL_POINTER = 0;

/** The alignment of every block the arena hands out, in bytes. */
export const ARENA_ALIGNMENT = 8;

/** The buffer size a fresh arena starts with, in bytes. */
export const DEFAULT_ARENA_BYTES = 64 * 1024;

/** The options an arena takes. */
export interface ArenaOptions {
  /** The size of the arena buffer in bytes, fixed for the life of the arena. */
  bytes?: number;
}

function roundUp(size: number, alignment: number): number {
  return Math.ceil(size / alignment) * alignment;
}

/** A bump arena: `alloc` advances the bump pointer, `reset` releases everything at once. */
export class Arena {
  private readonly buffer: Uint8Array;
  private readonly blocks = new Map<number, number>();
  private topOffset: number = ARENA_ALIGNMENT;

  constructor(options: ArenaOptions = {}) {
    const bytes = options.bytes ?? DEFAULT_ARENA_BYTES;
    if (!Number.isInteger(bytes) || bytes < ARENA_ALIGNMENT) {
      throw new RangeError(`arena: the buffer needs an integer size of at least ${ARENA_ALIGNMENT} bytes`);
    }
    this.buffer = new Uint8Array(bytes);
  }

  /** The size of the arena buffer in bytes. */
  get capacity(): number {
    return this.buffer.length;
  }

  /** The bump pointer: the offset the next block starts at. */
  get top(): number {
    return this.topOffset;
  }

  /** How many blocks have been handed out since the last reset. */
  get live(): number {
    return this.blocks.size;
  }

  /** How many bytes the blocks handed out since the last reset occupy, padding included. */
  get usedBytes(): number {
    return this.topOffset - ARENA_ALIGNMENT;
  }

  /** Whether `ptr` is the start of a block handed out since the last reset. */
  isLive(ptr: number): boolean {
    return this.blocks.has(ptr);
  }

  /** Hand out the next block of at least `size` bytes and advance the bump pointer. */
  alloc(size: number): number {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError("arena: an allocation size must be a positive integer");
    }
    const reserved = roundUp(size, ARENA_ALIGNMENT);
    const ptr = this.topOffset;
    if (ptr + reserved > this.buffer.length) {
      throw new RangeError(`arena: out of memory (needed ${reserved} bytes at ${ptr}, the buffer is ${this.buffer.length})`);
    }
    this.blocks.set(ptr, size);
    this.topOffset = ptr + reserved;
    return ptr;
  }

  /** Release every block: the bump pointer goes back to the start. A no-op on an empty arena. */
  reset(): void {
    if (this.blocks.size === 0 && this.topOffset === ARENA_ALIGNMENT) return;
    this.blocks.clear();
    this.topOffset = ARENA_ALIGNMENT;
  }

  /** Copy `length` bytes out of the block at `ptr`, starting `offset` bytes into it. */
  read(ptr: number, length: number, offset = 0): Uint8Array {
    const size = this.blockAt(ptr, "read");
    this.checkRange(size, offset, length, "read");
    recordCopy(`arena.read(ptr=${ptr}, length=${length})`);
    return this.buffer.slice(ptr + offset, ptr + offset + length);
  }

  /** Write `data` into the block at `ptr`, starting `offset` bytes into it. */
  write(ptr: number, data: ArrayLike<number> | Uint8Array, offset = 0): void {
    const size = this.blockAt(ptr, "write");
    this.checkRange(size, offset, data.length, "write");
    for (let i = 0; i < data.length; i++) this.buffer[ptr + offset + i] = data[i]!;
  }

  /** A view of `length` bytes of the block at `ptr`; the view is live, not a copy. */
  view(ptr: number, length: number, offset = 0): Uint8Array {
    const size = this.blockAt(ptr, "view");
    this.checkRange(size, offset, length, "view");
    return this.buffer.subarray(ptr + offset, ptr + offset + length);
  }

  private blockAt(ptr: number, call: string): number {
    const size = this.blocks.get(ptr);
    if (size === undefined) {
      throw new RangeError(`arena: ${call} of a pointer that is not a live block (${ptr})`);
    }
    return size;
  }

  private checkRange(size: number, offset: number, length: number, call: string): void {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(length) || length < 0) {
      throw new RangeError(`arena: a ${call} offset and length must be non-negative integers`);
    }
    if (offset + length > size) {
      throw new RangeError(`arena: ${call} of ${length} bytes at ${offset} runs past the block's ${size} bytes`);
    }
  }
}

/** Make a bump arena: the arena of WP-4.1.2. */
export function createArena(options: ArenaOptions = {}): Arena {
  return new Arena(options);
}
