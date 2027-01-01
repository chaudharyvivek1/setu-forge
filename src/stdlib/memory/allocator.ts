/** Setu Forge — the std.memory allocator interface (WP-4.1.1, "Allocator interface").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.1 std.memory" (WP-4.1.1 - WP-4.1.4), "Medium = allocator,
 * atomics, determinism." The package's scope line: "alloc, free, realloc with a size argument."
 * Work package: WP-4.1.1.
 *
 * What this module is
 * -------------------
 * The allocator the std.memory branch builds on: a byte heap with a pointer type, and the three
 * calls of the package's scope line.
 *
 *   alloc(size)        -> ptr      a block of at least `size` bytes
 *   free(ptr)          -> void     release the block
 *   realloc(ptr, size) -> ptr      a block of the new size that still holds the old bytes
 *
 * A pointer is the offset of the block in the heap buffer, so a pointer is a plain `number` and
 * the buffer is a `Uint8Array` — the same shape the wasm and zig runtime shims use
 * (`src/backend/wasm/runtime.ts`: "linear memory", `$__setu_alloc`). Bytes `0 .. 7` are reserved
 * so that `NULL_POINTER` (0) is never a live pointer.
 *
 * The model
 * ---------
 *   HeapAllocator   — one growable `Uint8Array` (`capacity` bytes), a bump pointer `top` and a
 *                     sorted free list of the blocks `free` has released. `alloc` takes the first
 *                     free block that fits (splitting it) and otherwise bumps `top`; the heap
 *                     grows when `top` reaches the end, up to `maxBytes`.
 *   Pointer         — a non-zero offset into the heap, a multiple of `ALLOC_ALIGNMENT` (8). Every
 *                     block is 8-byte aligned, so a block's payload can hold an 8-byte value at
 *                     its start; `allocAligned(size, align)` (WP-4.1.3) asks for more.
 *   Block           — a live allocation: `requested` bytes the caller asked for and `reserved`
 *                     bytes the heap set aside (`requested` rounded up to the alignment). Reads
 *                     and writes are bounded by `requested`; the padding is never visible.
 *
 * What `free` does
 * ----------------
 * A freed block goes back on the free list and is coalesced with a neighbour that is also free;
 * a free block that ends at `top` is given back to the bump pointer, so a run of allocate/free
 * cycles returns the heap to the state it started in. `free(NULL_POINTER)` is a no-op — freeing
 * nothing is not an error. A pointer that is not the start of a live block (a double free, an
 * offset into a block, an address that was never handed out) is refused with a `RangeError`.
 *
 * What `realloc` does
 * -------------------
 * `realloc(ptr, size)` takes a new block of `size` bytes, copies the smaller of the old and the
 * new `requested` size from the old block into it, frees the old block and returns the new
 * pointer. It is therefore not in-place: a caller holds the returned pointer, never the old one.
 * `realloc(NULL_POINTER, size)` is `alloc(size)`; `realloc(ptr, 0)` frees the block and returns
 * `NULL_POINTER`.
 *
 * Errors
 * ------
 * There is no diagnostic code for allocation (the 320-code catalogue has none), so a refused
 * call throws a `RangeError` with a message and leaves the heap unchanged: a size that is not a
 * positive integer (`alloc`), a size that is not a non-negative integer (`realloc`), an
 * allocation past `maxBytes` ("out of memory"), a free or realloc of a pointer that is not live,
 * and a read or write past the end of the block. The typed store's `StoreError`
 * (`src/runtime/memory-store.ts`, STD-057, WP-082) belongs to that module, not to this one.
 *
 * Determinism and purity
 * ----------------------
 * No I/O, no clock, no randomness, no global state: the same sequence of calls on a fresh
 * allocator gives the same pointers. A frozen option object is read and never modified. One
 * exception: the copy counter (WP-4.5.4, `copy-count.ts`) — `read`, `realloc` and the heap growth
 * in `ensureCapacity` record a copy into it. It holds no bytes and no pointers, and every other
 * call is pure.
 *
 * Aligned allocation (WP-4.1.3, "32-byte aligned buffers for SIMD")
 * --------------------------------------------------------------
 * `allocAligned(size, align)` is `alloc(size)` at the alignment the caller needs: the returned
 * pointer is a multiple of `align`, for a power of two `align` (1, 2, 4, 8, 16, 32, 64, 256 ...).
 * `alloc(size)` is the same call at `ALLOC_ALIGNMENT` (8). A block is still reserved in multiples
 * of 8 bytes, so an alignment below 8 costs nothing.
 *
 * How the padding is handled: the block starts at the first address at or after the free block (or
 * the bump pointer) that is a multiple of `align`. The bytes between the two are a free range, not
 * a leak — a released block that is not aligned is split, its unaligned head going back on the
 * free list, and a bump to an aligned address records the gap before it as a free block. Nothing
 * is lost, and the next ordinary `alloc` can use the padding.
 *
 * An `align` that is not a positive power of two (0, a negative number, 3, 24, a fraction, NaN,
 * Infinity) is refused with a `RangeError` and leaves the heap unchanged, like every other
 * refused call in this module. There is no diagnostic code for it: the 320-code catalogue has
 * no allocation or alignment code.
 *
 * The leak check (WP-4.1.4, "Leak check in tests")
 * -----------------------------------------------
 * `assertNoLeaks(allocator, label?)` is the check a test calls at the end of a body that should
 * have freed everything: it throws an Error naming the live blocks when `liveAllocations` is not
 * 0 — "leak check: 1 live allocation at the end of <label> (24 bytes)" — and returns quietly when
 * the count is 0. The count is the allocator's own (`liveAllocations`, `liveBytes`), so a second
 * allocator made by the same test does not mask a leak in the first. An arena is checked by its
 * own `Arena.live` (`src/stdlib/memory/arena.ts`, WP-4.1.2), which `reset()` takes to 0.
 *
 * A leak is a test assertion failure, not a compiler diagnostic: the 320-code catalogue has no
 * leak code, and StoreError (`docs/setu-plan/03-stdlib/memory.md`) belongs to the typed store.
 *
 * What is not here
 * ----------------
 * The arena (WP-4.1.2, `src/stdlib/memory/arena.ts`), the
 * typed store in `src/runtime/memory-store.ts` (WP-082), the SIMD kernels (branch 5.3), and the
 * wasm and zig runtime shims' own allocators. Nothing in the compiler calls this module yet: it
 * is the interface the rest of branch 4.1 is built on.
 */

import { recordCopy } from "./copy-count.js";

/** The null pointer: never a live block. Bytes `0 .. 7` of the heap are reserved for it. */
export const NULL_POINTER = 0;

/** The alignment of every block the heap hands out, in bytes. */
export const ALLOC_ALIGNMENT = 8;

/** The heap size a fresh allocator starts with, in bytes. */
export const DEFAULT_CAPACITY_BYTES = 64 * 1024;

/** The most the heap may grow to unless the caller sets `maxBytes`, in bytes. */
export const DEFAULT_MAX_BYTES = 256 * 1024 * 1024;

/** The allocator interface: the three calls of WP-4.1.1 and the counters a test can read. */
export interface Allocator {
  /** Reserve a block of at least `size` bytes and return its pointer. */
  alloc(size: number): number;
  /** Reserve a block of at least `size` bytes at a pointer that is a multiple of `align`. */
  allocAligned(size: number, align: number): number;
  /** Release the block at `ptr`. Freeing `NULL_POINTER` is a no-op. */
  free(ptr: number): void;
  /** Return a block of `size` bytes that still holds the old bytes, and release `ptr`. */
  realloc(ptr: number, size: number): number;
  /** How many blocks are live right now. */
  readonly liveAllocations: number;
  /** How many bytes the live blocks hold, padding included. */
  readonly liveBytes: number;
}

/** The options a heap allocator takes. */
export interface AllocatorOptions {
  /** The initial heap size in bytes; the heap grows past it on demand. */
  bytes?: number;
  /** The most the heap may grow to, in bytes. An allocation past it is out of memory. */
  maxBytes?: number;
}

/** One block the caller holds: what it asked for and what the heap set aside. */
interface Block {
  requested: number;
  reserved: number;
}

/** One released range of the heap: `size` bytes at `offset`, aligned. */
interface FreeBlock {
  offset: number;
  size: number;
}

function roundUp(size: number, alignment: number): number {
  return Math.ceil(size / alignment) * alignment;
}

/** Check that `align` is a positive power of two and return it; anything else is refused. */
function checkAlignment(align: number): number {
  if (!Number.isInteger(align) || align < 1 || !Number.isInteger(Math.log2(align))) {
    throw new RangeError(`allocator: an alignment must be a positive power of two (got ${align})`);
  }
  return align;
}

/** A byte heap with `alloc`, `free` and `realloc`, over one growable `Uint8Array`. */
export class HeapAllocator implements Allocator {
  private buffer: Uint8Array;
  /** The end of the bump-allocated region: the offset the next bump allocation starts at. */
  private top: number = ALLOC_ALIGNMENT;
  private readonly blocks = new Map<number, Block>();
  /** The released ranges, sorted by offset and never adjacent to one another. */
  private readonly freeList: FreeBlock[] = [];
  private readonly maxBytes: number;
  private liveBytesHeld = 0;

  constructor(options: AllocatorOptions = {}) {
    const bytes = options.bytes ?? DEFAULT_CAPACITY_BYTES;
    if (!Number.isInteger(bytes) || bytes < ALLOC_ALIGNMENT) {
      throw new RangeError(`allocator: the heap needs an integer size of at least ${ALLOC_ALIGNMENT} bytes`);
    }
    const maxBytes = options.maxBytes ?? Math.max(DEFAULT_MAX_BYTES, bytes);
    if (!Number.isInteger(maxBytes) || maxBytes < bytes) {
      throw new RangeError("allocator: maxBytes must be an integer of at least the initial heap size");
    }
    this.buffer = new Uint8Array(bytes);
    this.maxBytes = maxBytes;
  }

  /** How many blocks are live right now. */
  get liveAllocations(): number {
    return this.blocks.size;
  }

  /** How many bytes the live blocks hold, padding included. */
  get liveBytes(): number {
    return this.liveBytesHeld;
  }

  /** The size of the heap buffer in bytes. */
  get capacity(): number {
    return this.buffer.length;
  }

  /** Whether `ptr` is the start of a live block. */
  isLive(ptr: number): boolean {
    return this.blocks.has(ptr);
  }

  /** Reserve a block of at least `size` bytes and return its pointer. */
  alloc(size: number): number {
    const requested = this.checkSize(size);
    const reserved = roundUp(requested, ALLOC_ALIGNMENT);

    // First fit: the lowest released block that fits, split when it is larger than needed.
    for (let i = 0; i < this.freeList.length; i++) {
      const block = this.freeList[i]!;
      if (block.size < reserved) continue;
      const ptr = block.offset;
      if (block.size === reserved) this.freeList.splice(i, 1);
      else this.freeList[i] = { offset: block.offset + reserved, size: block.size - reserved };
      return this.take(ptr, requested, reserved);
    }

    // Otherwise bump: the next block starts at `top` and `top` moves past it.
    const ptr = this.top;
    this.ensureCapacity(ptr + reserved);
    this.top = ptr + reserved;
    return this.take(ptr, requested, reserved);
  }

  /** Reserve a block of at least `size` bytes at a pointer that is a multiple of `align`.
   *  `align` must be a power of two; `alloc(size)` is this call at `ALLOC_ALIGNMENT` (8). */
  allocAligned(size: number, align: number = ALLOC_ALIGNMENT): number {
    const requested = this.checkSize(size);
    const alignment = checkAlignment(align);
    const reserved = roundUp(requested, ALLOC_ALIGNMENT);

    // First fit: the lowest released block that fits and can be aligned inside itself. The
    // unaligned head of the block (if any) and what is left after the reservation stay free.
    for (let i = 0; i < this.freeList.length; i++) {
      const block = this.freeList[i]!;
      const pad = roundUp(block.offset, alignment) - block.offset;
      if (block.size - pad < reserved) continue;
      const ptr = block.offset + pad;
      const rest = block.size - pad - reserved;
      const replacement: FreeBlock[] = [];
      if (pad > 0) replacement.push({ offset: block.offset, size: pad });
      if (rest > 0) replacement.push({ offset: ptr + reserved, size: rest });
      this.freeList.splice(i, 1, ...replacement);
      return this.take(ptr, requested, reserved);
    }

    // Otherwise bump to the next aligned address. The gap before it is a free block, not a leak.
    const ptr = roundUp(this.top, alignment);
    this.ensureCapacity(ptr + reserved);
    const pad = ptr - this.top;
    this.top = ptr + reserved;
    if (pad > 0) this.release(ptr - pad, pad);
    return this.take(ptr, requested, reserved);
  }

  /** Release the block at `ptr`. Freeing `NULL_POINTER` is a no-op. */
  free(ptr: number): void {
    if (ptr === NULL_POINTER) return;
    const block = this.blockAt(ptr, "free");
    this.blocks.delete(ptr);
    this.liveBytesHeld -= block.reserved;
    this.release(ptr, block.reserved);
  }

  /** Return a block of `size` bytes that still holds the old bytes, and release `ptr`. */
  realloc(ptr: number, size: number): number {
    if (!Number.isInteger(size) || size < 0) {
      throw new RangeError("allocator: a realloc size must be a non-negative integer");
    }
    if (ptr === NULL_POINTER) {
      if (size === 0) return NULL_POINTER;
      return this.alloc(size);
    }
    const block = this.blockAt(ptr, "realloc");
    if (size === 0) {
      this.free(ptr);
      return NULL_POINTER;
    }
    const next = this.alloc(size);
    const keep = Math.min(block.requested, size);
    recordCopy(`allocator.realloc(ptr=${ptr}, size=${size})`);
    // `alloc` may have grown the heap, so copy from the buffer as it is now.
    this.buffer.copyWithin(next, ptr, ptr + keep);
    this.free(ptr);
    return next;
  }

  /** Copy `length` bytes out of the block at `ptr`, starting `offset` bytes into it. */
  read(ptr: number, length: number, offset = 0): Uint8Array {
    const block = this.blockAt(ptr, "read");
    this.checkRange(block, offset, length, "read");
    recordCopy(`allocator.read(ptr=${ptr}, length=${length})`);
    return this.buffer.slice(ptr + offset, ptr + offset + length);
  }

  /** Write `data` into the block at `ptr`, starting `offset` bytes into it. */
  write(ptr: number, data: ArrayLike<number> | Uint8Array, offset = 0): void {
    const block = this.blockAt(ptr, "write");
    this.checkRange(block, offset, data.length, "write");
    for (let i = 0; i < data.length; i++) this.buffer[ptr + offset + i] = data[i]!;
  }

  /** A view of `length` bytes of the block at `ptr`; the view is live, not a copy. */
  view(ptr: number, length: number, offset = 0): Uint8Array {
    const block = this.blockAt(ptr, "view");
    this.checkRange(block, offset, length, "view");
    return this.buffer.subarray(ptr + offset, ptr + offset + length);
  }

  private take(ptr: number, requested: number, reserved: number): number {
    this.blocks.set(ptr, { requested, reserved });
    this.liveBytesHeld += reserved;
    return ptr;
  }

  private checkSize(size: number): number {
    if (!Number.isInteger(size) || size < 1) {
      throw new RangeError("allocator: an allocation size must be a positive integer");
    }
    return size;
  }

  private blockAt(ptr: number, call: string): Block {
    const block = this.blocks.get(ptr);
    if (block === undefined) {
      throw new RangeError(`allocator: ${call} of a pointer that is not a live block (${ptr})`);
    }
    return block;
  }

  private checkRange(block: Block, offset: number, length: number, call: string): void {
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(length) || length < 0) {
      throw new RangeError(`allocator: a ${call} offset and length must be non-negative integers`);
    }
    if (offset + length > block.requested) {
      throw new RangeError(
        `allocator: ${call} of ${length} bytes at ${offset} runs past the block's ${block.requested} bytes`,
      );
    }
  }

  /** Put a released range back, coalescing it with its free neighbours and with the bump tail. */
  private release(offset: number, size: number): void {
    const free = this.freeList;
    let i = 0;
    while (i < free.length && free[i]!.offset < offset) i++;
    free.splice(i, 0, { offset, size });

    const current = free[i]!;
    const next = free[i + 1];
    if (next !== undefined && current.offset + current.size === next.offset) {
      free[i] = { offset: current.offset, size: current.size + next.size };
      free.splice(i + 1, 1);
    }
    const merged = free[i]!;
    const previous = i > 0 ? free[i - 1] : undefined;
    if (previous !== undefined && previous.offset + previous.size === merged.offset) {
      free[i - 1] = { offset: previous.offset, size: previous.size + merged.size };
      free.splice(i, 1);
    }

    // A free range that ends at the bump pointer is handed back to it.
    for (;;) {
      const last = free[free.length - 1];
      if (last === undefined || last.offset + last.size !== this.top) break;
      this.top = last.offset;
      free.pop();
    }
  }

  private ensureCapacity(needed: number): void {
    if (needed <= this.buffer.length) return;
    if (needed > this.maxBytes) {
      throw new RangeError(`allocator: out of memory (needed ${needed} bytes, the limit is ${this.maxBytes})`);
    }
    let next = this.buffer.length;
    while (next < needed) next = Math.min(next * 2, this.maxBytes);
    recordCopy(`allocator.ensureCapacity(needed=${needed})`);
    const grown = new Uint8Array(next);
    grown.set(this.buffer);
    this.buffer = grown;
  }
}

/** Make a heap allocator: the std.memory allocator interface of WP-4.1.1. */
export function createAllocator(options: AllocatorOptions = {}): HeapAllocator {
  return new HeapAllocator(options);
}

/** The leak check of WP-4.1.4: throw when `allocator` still holds a live block.
 *
 *  A test body that should have freed everything calls this at its end: it returns quietly when
 *  `liveAllocations` is 0, and throws an Error naming the count and the bytes that are still
 *  held otherwise — "leak check: 1 live allocation at the end of <label> (24 bytes)". The count
 *  is the allocator's own, so two allocators in one test do not mask each other's leaks. */
export function assertNoLeaks(allocator: Allocator, label: string = "the test body"): void {
  const live = allocator.liveAllocations;
  if (live === 0) return;
  const blocks = live === 1 ? "1 live allocation" : `${live} live allocations`;
  throw new Error(`leak check: ${blocks} at the end of ${label} (${allocator.liveBytes} bytes)`);
}
