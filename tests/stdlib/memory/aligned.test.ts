/** WP-4.1.3 acceptance test — aligned allocation: 32-byte buffers for SIMD.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.1 std.memory" and "Medium = allocator, atomics,
 * determinism." The package's scope line: "32-byte aligned buffers for SIMD." Its acceptance
 * line: "Address is aligned in a test."
 * Work package: WP-4.1.3 (aligned allocation), on the allocator of WP-4.1.1.
 *
 * An address is the block's byte offset in the heap (`src/stdlib/memory/allocator.ts`), so
 * "aligned" means `ptr % align === 0`. `allocAligned(size, align)` takes the alignment the
 * caller needs; `alloc(size)` is the same call at the default 8-byte alignment.
 *
 * Sections of the test:
 *   1. "aligned allocation: 32-byte buffers for SIMD" — the acceptance test: a 32-byte aligned
 *      allocation is a multiple of 32 for sizes 1, 31, 32, 33 and 1024, the alignment holds on
 *      the second and third allocation after a 1-byte one, and an alignment that is not a power
 *      of two is refused;
 *   2. the block is an ordinary block: live, writable and readable, distinct from the others,
 *      counted by the allocator, and its memory is handed out again once it is freed;
 *   3. the alignments: 1, 2, 4 and 8 are accepted (a block is 8-byte aligned already), 64 and
 *      256 hold too, and a padding gap left by the bump pointer is not lost;
 *   4. the checks: an alignment that is zero, negative, fractional or not a power of two is
 *      refused with a RangeError and leaves the heap unchanged.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ALLOC_ALIGNMENT,
  NULL_POINTER,
  createAllocator,
} from "../../../src/stdlib/memory/allocator.js";

test("aligned allocation: 32-byte buffers for SIMD", () => {
  const alloc = createAllocator();

  // Sizes 1, 31, 32, 33 and 1024: every one is a multiple of 32 from the heap start.
  for (const size of [1, 31, 32, 33, 1024]) {
    const ptr = alloc.allocAligned(size, 32);
    assert.notEqual(ptr, NULL_POINTER);
    assert.equal(ptr % 32, 0, `a ${size}-byte block at ${ptr} is 32-byte aligned`);
    assert.equal(alloc.isLive(ptr), true);
    assert.ok(alloc.read(ptr, 0).length === 0, "the block is readable");
  }

  // A 1-byte block, then two aligned ones: the alignment still holds on the second and the third.
  const small = alloc.alloc(1);
  assert.equal(small % ALLOC_ALIGNMENT, 0);
  const second = alloc.allocAligned(7, 32);
  const third = alloc.allocAligned(64, 32);
  assert.equal(second % 32, 0, "the second aligned allocation after a 1-byte one is aligned");
  assert.equal(third % 32, 0, "the third aligned allocation after a 1-byte one is aligned");
  assert.ok(second !== small && third !== second && third !== small, "the pointers are distinct");

  // A request with an alignment that is not a power of two is refused.
  assert.throws(() => alloc.allocAligned(16, 3), RangeError);
  assert.throws(() => alloc.allocAligned(16, 24), RangeError);
});

test("aligned allocation: the block is an ordinary block of the heap", () => {
  const alloc = createAllocator();
  const before = alloc.liveAllocations;

  const ptr = alloc.allocAligned(32, 32);
  assert.equal(alloc.liveAllocations, before + 1);
  assert.equal(alloc.isLive(ptr), true);

  // The payload round-trips, and the padding up to the alignment is not part of the block.
  alloc.write(ptr, [1, 2, 3, 4], 0);
  assert.deepEqual([...alloc.read(ptr, 4)], [1, 2, 3, 4]);
  assert.throws(() => alloc.read(ptr, 33), RangeError, "a read past the block is refused");

  // Freeing it releases the block and hands the aligned memory out again.
  alloc.free(ptr);
  assert.equal(alloc.isLive(ptr), false);
  const again = alloc.allocAligned(32, 32);
  assert.equal(again % 32, 0);
  assert.equal(alloc.liveAllocations, before + 1);
  alloc.free(again);
  assert.equal(alloc.liveAllocations, before);
});

test("aligned allocation: the alignments", () => {
  const alloc = createAllocator();

  // 1, 2, 4 and 8 are powers of two a block already satisfies; 64 and 256 hold too.
  for (const align of [1, 2, 4, 8, 16, 64, 256]) {
    const ptr = alloc.allocAligned(3, align);
    assert.equal(ptr % align, 0, `a 3-byte block at ${ptr} is ${align}-byte aligned`);
  }

  // The padding between the bump pointer and the aligned address is not lost: the heap hands it
  // out again, so a run of aligned allocations does not grow the heap by more than its padding.
  const a = createAllocator({ bytes: 4096 });
  const one = a.alloc(1);
  const two = a.allocAligned(16, 64);
  assert.equal(two % 64, 0);
  const gap = two - (one + ALLOC_ALIGNMENT);
  assert.ok(gap >= 0 && gap < 64, "the gap is smaller than the alignment");
  const filled = a.alloc(gap);
  assert.ok(filled > one && filled < two, "the padding gap between them is a free block");
  assert.equal(a.liveAllocations, 3);

  // A default allocation is the 8-byte alignment, unchanged.
  assert.equal(alloc.alloc(5) % ALLOC_ALIGNMENT, 0);
});

test("aligned allocation: a bad alignment is refused and the heap is unchanged", () => {
  const alloc = createAllocator();
  const live = alloc.liveAllocations;
  const bytes = alloc.liveBytes;

  for (const bad of [0, -32, 3, 5, 6, 24, 48, 100, 32.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => alloc.allocAligned(16, bad), RangeError, `alignment ${bad} is refused`);
  }

  assert.equal(alloc.liveAllocations, live);
  assert.equal(alloc.liveBytes, bytes);
  assert.equal(alloc.allocAligned(16, 32) % 32, 0, "a good alignment still works afterwards");
});
