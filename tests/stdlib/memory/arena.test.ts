/** WP-4.1.2 acceptance test — the bump arena.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.1 std.memory" and "Medium = allocator, atomics,
 * determinism." The package's scope line: "A bump arena with a reset." Its acceptance line:
 * "Reset frees everything in one call." `src/backend/wasm/runtime.ts` (`$__setu_alloc`): "the bump
 * allocator: no free, every allocation is 8-byte aligned".
 * Work package: WP-4.1.2 (arena).
 *
 * An arena is one fixed buffer and one bump pointer: `alloc(size)` hands out the next block at the
 * pointer and advances it, `reset()` puts the pointer back at the start so every block allocated
 * from the arena is dead and the memory is handed out again. There is no `free` — a single reset
 * is the whole release. A pointer is the offset of the block in the arena buffer; `NULL_POINTER`
 * (0) is never a live pointer.
 *
 * Sections of the test:
 *   1. "arena: bump allocation and reset" — the acceptance test: a run of allocations advances the
 *      bump pointer without overlap, one `reset()` makes every allocation dead and the next
 *      allocation reuses the same memory, and reset on an empty arena is a no-op;
 *   2. the block: aligned, distinct, non-overlapping pointers, payload written and read back;
 *   3. reset: the live count and the used bytes go back to zero, old pointers are dead, and a
 *      second reset changes nothing;
 *   4. the checks: a size that is not a positive integer is refused, an allocation past the arena
 *      buffer is refused without moving the pointer, and a read or write past the block is
 *      refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  ARENA_ALIGNMENT,
  Arena,
  DEFAULT_ARENA_BYTES,
  NULL_POINTER,
  createArena,
} from "../../../src/stdlib/memory/arena.js";

test("arena: bump allocation and reset", () => {
  const arena = createArena({ bytes: 4096 });

  // A run of allocations: the bump pointer advances and nothing overlaps.
  const sizes = [1, 7, 8, 9, 31, 32, 33, 64, 128];
  const blocks: { ptr: number; size: number; tag: number }[] = [];
  let previousEnd = ARENA_ALIGNMENT;
  for (const [i, size] of sizes.entries()) {
    const ptr = arena.alloc(size);
    assert.notEqual(ptr, NULL_POINTER);
    assert.ok(ptr >= previousEnd, "the bump pointer only moves forward");
    assert.equal(ptr % ARENA_ALIGNMENT, 0, "every block is aligned");
    previousEnd = ptr + size;
    arena.write(ptr, new Uint8Array(size).fill(i + 1));
    blocks.push({ ptr, size, tag: i + 1 });
  }
  assert.equal(arena.live, sizes.length);
  assert.equal(arena.usedBytes, blocks[blocks.length - 1]!.ptr + blocks[blocks.length - 1]!.size - ARENA_ALIGNMENT);

  // Nothing overlapped: every block still holds its own bytes.
  for (const block of blocks) {
    assert.deepEqual([...arena.read(block.ptr, block.size)], new Array(block.size).fill(block.tag));
  }
  const topBeforeReset = arena.top;
  assert.ok(topBeforeReset > ARENA_ALIGNMENT);

  // One reset() call frees everything.
  arena.reset();
  assert.equal(arena.live, 0);
  assert.equal(arena.usedBytes, 0);
  assert.equal(arena.top, ARENA_ALIGNMENT, "the bump pointer is back at the start");
  for (const block of blocks) {
    assert.equal(arena.isLive(block.ptr), false, "every allocation from that arena is dead");
  }

  // The next allocation reuses the same memory.
  const first = blocks[0]!;
  const again = arena.alloc(first.size);
  assert.equal(again, first.ptr, "the next allocation reuses the same memory");
  assert.equal(arena.live, 1);
  arena.write(again, [42]);
  assert.deepEqual([...arena.read(again, 1)], [42]);

  // Reset on an empty arena is a no-op.
  const empty = createArena({ bytes: 256 });
  assert.equal(empty.live, 0);
  assert.equal(empty.top, ARENA_ALIGNMENT);
  assert.equal(empty.reset(), undefined);
  assert.equal(empty.live, 0);
  assert.equal(empty.top, ARENA_ALIGNMENT);
  assert.equal(empty.usedBytes, 0);
  const afterEmptyReset = empty.alloc(16);
  assert.equal(afterEmptyReset, ARENA_ALIGNMENT, "an empty arena still starts at the first block");

  // A reset is idempotent.
  arena.reset();
  arena.reset();
  assert.equal(arena.live, 0);
  assert.equal(arena.top, ARENA_ALIGNMENT);
});

test("arena: blocks are distinct and a reset hands out the same offsets in the same order", () => {
  const arena = createArena({ bytes: 1024 });

  const first = [arena.alloc(8), arena.alloc(24), arena.alloc(1)];
  assert.equal(new Set(first).size, 3, "every pointer is distinct");
  const sorted = [...first].sort((a, b) => a - b);
  assert.deepEqual(sorted, first, "a bump arena hands out offsets in increasing order");

  arena.reset();
  const second = [arena.alloc(8), arena.alloc(24), arena.alloc(1)];
  assert.deepEqual(second, first, "the same run of allocations lands at the same offsets");

  assert.equal(arena.isLive(second[0]!), true);
  arena.reset();
  assert.equal(arena.isLive(second[0]!), false);
  assert.equal(arena.isLive(second[1]!), false);
  assert.equal(arena.isLive(second[2]!), false);
});

test("arena: a bad size or a full arena is refused without moving the pointer", () => {
  const arena = createArena({ bytes: 128 });

  assert.throws(() => arena.alloc(0), RangeError, "a zero size is refused");
  assert.throws(() => arena.alloc(-4), RangeError, "a negative size is refused");
  assert.throws(() => arena.alloc(2.5), RangeError, "a fractional size is refused");
  assert.equal(arena.live, 0);
  assert.equal(arena.top, ARENA_ALIGNMENT);

  const block = arena.alloc(64);
  const topAfterBlock = arena.top;
  assert.throws(() => arena.alloc(1024), RangeError, "an allocation past the arena buffer is refused");
  assert.equal(arena.top, topAfterBlock, "a refused allocation does not move the bump pointer");
  assert.equal(arena.live, 1);

  assert.equal(arena.isLive(block), true);
  assert.equal(arena.isLive(block + 1), false);
  assert.throws(() => arena.read(block, 65), RangeError, "a read past the block is refused");
  assert.throws(() => arena.write(block, new Uint8Array(65)), RangeError, "a write past the block is refused");
  assert.throws(() => arena.read(block + 8, 1), RangeError, "a read at an offset inside no block is refused");

  assert.ok(DEFAULT_ARENA_BYTES >= 1024);
  assert.ok(new Arena() instanceof Arena);
});

test("arena: the arena buffer is fixed at construction", () => {
  const arena = createArena({ bytes: 64 });
  assert.equal(arena.capacity, 64);
  assert.equal(arena.alloc(64 - ARENA_ALIGNMENT), ARENA_ALIGNMENT);
  assert.throws(() => arena.alloc(1), RangeError, "the arena does not grow");
  arena.reset();
  assert.equal(arena.alloc(64 - ARENA_ALIGNMENT), ARENA_ALIGNMENT);
});
