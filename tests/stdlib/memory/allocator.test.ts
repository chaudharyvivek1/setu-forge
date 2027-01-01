/** WP-4.1.1 acceptance test — the std.memory allocator interface.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.1 std.memory" and "Medium = allocator, atomics,
 * determinism." The package's scope line: "alloc, free, realloc with a size argument." Its
 * acceptance line: "A test allocates and frees 10k buffers."
 * Work package: WP-4.1.1 (allocator interface).
 *
 * The allocator is a byte heap with a pointer type: a pointer is the offset of the block in the
 * heap, `NULL_POINTER` (0) is never a live pointer. `alloc(size)` returns a block of at least
 * `size` bytes, `free(ptr)` releases it, `realloc(ptr, size)` returns a block of the new size that
 * still holds the old bytes. The allocator counts its live allocations and its reserved bytes.
 *
 * Sections of the test:
 *   1. "allocator: alloc, free, realloc with a size argument" — the acceptance test: 10,000
 *      buffers allocated and freed, realloc keeps the old bytes and honours the new size, the
 *      live-allocation count returns to zero;
 *   2. the block: distinct, non-overlapping, aligned pointers; the payload written and read back;
 *   3. free: a freed pointer is no longer live, free of NULL_POINTER is a no-op, a double free and
 *      a free of an unknown pointer are refused, and freed memory is handed out again;
 *   4. realloc: grows and shrinks, keeps the prefix, realloc(NULL, n) allocates, realloc(ptr, 0)
 *      frees;
 *   5. the checks: a size that is not a positive integer is refused, an allocation past the
 *      configured limit is refused, and the heap grows past its initial capacity.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ALLOC_ALIGNMENT,
  DEFAULT_CAPACITY_BYTES,
  HeapAllocator,
  NULL_POINTER,
  createAllocator,
} from "../../../src/stdlib/memory/allocator.js";

test("allocator: alloc, free, realloc with a size argument", () => {
  const alloc = createAllocator();

  // 10,000 buffers of varying size: allocate, write a byte, check it is live and distinct.
  const buffers: { ptr: number; size: number; tag: number }[] = [];
  for (let i = 0; i < 10_000; i++) {
    const size = 1 + (i % 64);
    const ptr = alloc.alloc(size);
    assert.notEqual(ptr, NULL_POINTER);
    assert.equal(alloc.isLive(ptr), true);
    alloc.write(ptr, [i % 256]);
    buffers.push({ ptr, size, tag: i % 256 });
  }

  assert.equal(alloc.liveAllocations, 10_000);
  assert.equal(new Set(buffers.map((b) => b.ptr)).size, 10_000, "every pointer is distinct");
  assert.ok(alloc.liveBytes >= buffers.reduce((n, b) => n + b.size, 0));

  // Nothing overlapped: every tag is still where it was written.
  for (const b of buffers) {
    assert.deepEqual([...alloc.read(b.ptr, 1)], [b.tag]);
  }

  // Free them all: the live count and the reserved bytes come back to zero.
  for (const b of buffers) {
    alloc.free(b.ptr);
    assert.equal(alloc.isLive(b.ptr), false);
  }
  assert.equal(alloc.liveAllocations, 0);
  assert.equal(alloc.liveBytes, 0);

  // realloc keeps the old bytes and honours the new size.
  const ptr = alloc.alloc(8);
  alloc.write(ptr, [1, 2, 3, 4, 5, 6, 7, 8]);
  const grown = alloc.realloc(ptr, 64);
  assert.notEqual(grown, NULL_POINTER);
  assert.equal(alloc.liveAllocations, 1);
  assert.deepEqual([...alloc.read(grown, 8)], [1, 2, 3, 4, 5, 6, 7, 8]);
  alloc.write(grown, [9, 9, 9, 9], 60); // the last four bytes of the new size are writable
  assert.deepEqual([...alloc.read(grown, 4, 60)], [9, 9, 9, 9]);

  const shrunk = alloc.realloc(grown, 4);
  assert.equal(alloc.liveAllocations, 1);
  assert.deepEqual([...alloc.read(shrunk, 4)], [1, 2, 3, 4]);
  assert.throws(() => alloc.read(shrunk, 5), RangeError, "the shrunk block is only 4 bytes");

  alloc.free(shrunk);
  assert.equal(alloc.liveAllocations, 0);
  assert.equal(alloc.liveBytes, 0);
});

test("allocator: pointers are aligned, distinct and do not overlap", () => {
  const alloc = createAllocator();
  const blocks = [1, 7, 8, 9, 31, 32, 33, 1024].map((size) => ({ size, ptr: alloc.alloc(size) }));

  for (const block of blocks) {
    assert.equal(block.ptr % ALLOC_ALIGNMENT, 0, `pointer ${block.ptr} is ${ALLOC_ALIGNMENT}-byte aligned`);
    assert.ok(block.ptr >= ALLOC_ALIGNMENT, "the first bytes are reserved so 0 is never a pointer");
  }
  const sorted = [...blocks].sort((a, b) => a.ptr - b.ptr);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    assert.ok(prev.ptr + prev.size <= cur.ptr, "blocks do not overlap");
  }

  // A full write to every block and a read back: the payload is per-block.
  blocks.forEach((block, i) => {
    alloc.write(block.ptr, new Uint8Array(block.size).fill(i + 1));
  });
  blocks.forEach((block, i) => {
    assert.deepEqual([...alloc.read(block.ptr, block.size)], new Array(block.size).fill(i + 1));
  });

  for (const block of blocks) alloc.free(block.ptr);
  assert.equal(alloc.liveAllocations, 0);
});

test("allocator: free releases a block, and freed memory is handed out again", () => {
  const alloc = createAllocator({ bytes: 256 });

  assert.equal(alloc.free(NULL_POINTER), undefined, "free(NULL) is a no-op");
  assert.equal(alloc.liveAllocations, 0);

  const a = alloc.alloc(16);
  const b = alloc.alloc(16);
  assert.notEqual(a, b);
  alloc.free(a);
  assert.equal(alloc.isLive(a), false);
  assert.equal(alloc.isLive(b), true);
  assert.equal(alloc.liveAllocations, 1);

  const c = alloc.alloc(16);
  assert.equal(c, a, "the freed block is reused");
  assert.equal(alloc.liveAllocations, 2);

  // The reused block is live again as `c`; freeing it twice in a row is a double free.
  alloc.free(c);
  assert.throws(() => alloc.free(c), RangeError, "a double free is refused");
  assert.throws(() => alloc.free(b + 1), RangeError, "a pointer that is not a block start is refused");
  assert.throws(() => alloc.free(4096), RangeError, "an unknown pointer is refused");
  assert.equal(alloc.liveAllocations, 1);
});

test("allocator: realloc of NULL allocates and realloc to zero frees", () => {
  const alloc = createAllocator();

  const ptr = alloc.realloc(NULL_POINTER, 12);
  assert.notEqual(ptr, NULL_POINTER);
  assert.equal(alloc.liveAllocations, 1);
  alloc.write(ptr, [7, 7, 7, 7]);

  const same = alloc.realloc(ptr, 12);
  assert.equal(alloc.liveAllocations, 1, "one block in, one block out");
  assert.deepEqual([...alloc.read(same, 4)], [7, 7, 7, 7]);

  const gone = alloc.realloc(same, 0);
  assert.equal(gone, NULL_POINTER);
  assert.equal(alloc.liveAllocations, 0);
  assert.equal(alloc.liveBytes, 0);

  assert.throws(() => alloc.realloc(ptr, 8), RangeError, "realloc of a freed pointer is refused");
});

test("allocator: bad sizes and a limit past the heap are refused", () => {
  const alloc = createAllocator({ bytes: 128, maxBytes: 128 });

  assert.throws(() => alloc.alloc(0), RangeError, "a zero size is refused");
  assert.throws(() => alloc.alloc(-1), RangeError, "a negative size is refused");
  assert.throws(() => alloc.alloc(1.5), RangeError, "a fractional size is refused");
  assert.throws(() => alloc.alloc(Number.NaN), RangeError, "NaN is refused");
  assert.equal(alloc.liveAllocations, 0);

  const big = alloc.alloc(100);
  assert.throws(() => alloc.alloc(100), RangeError, "past maxBytes the heap reports out of memory");
  assert.equal(alloc.liveAllocations, 1, "a refused allocation changes nothing");
  alloc.free(big);
  assert.equal(alloc.liveAllocations, 0);

  assert.throws(() => alloc.write(big, [1], 0), RangeError, "writing to a freed block is refused");
  assert.throws(() => alloc.read(big, 1), RangeError, "reading a freed block is refused");

  const bounded = alloc.alloc(128 - ALLOC_ALIGNMENT);
  assert.notEqual(bounded, NULL_POINTER);
  assert.throws(() => alloc.read(bounded, 129), RangeError, "a read past the block is refused");
  assert.throws(() => alloc.write(bounded, new Uint8Array(129)), RangeError, "a write past the block is refused");
  alloc.free(bounded);
});

test("allocator: the heap grows past its initial capacity and the defaults are sane", () => {
  const alloc = createAllocator({ bytes: 64 });
  assert.ok(alloc.capacity >= 64);
  assert.ok(DEFAULT_CAPACITY_BYTES >= 1024);
  assert.ok(ALLOC_ALIGNMENT >= 1);

  const a = alloc.alloc(64);
  const b = alloc.alloc(64);
  const c = alloc.alloc(1024);
  assert.ok(alloc.capacity >= 1024 + 64 + 64 + ALLOC_ALIGNMENT, "the heap grew to fit");
  assert.equal(alloc.liveAllocations, 3);
  assert.equal(new Set([a, b, c]).size, 3);
  alloc.free(a);
  alloc.free(b);
  alloc.free(c);
  assert.equal(alloc.liveAllocations, 0);
  assert.equal(alloc.liveBytes, 0);

  assert.ok(new HeapAllocator() instanceof HeapAllocator);
});
