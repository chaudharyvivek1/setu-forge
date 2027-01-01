/** WP-4.1.4 acceptance test — the std.memory leak check at test end.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.1 std.memory" (WP-4.1.1 - WP-4.1.4), "Medium = allocator,
 * atomics, determinism." The package's scope line: "Count live allocations at test end." Its
 * acceptance line: "Zero live allocations."
 * Work package: WP-4.1.4 (leak check in tests).
 *
 * The allocator counts its live blocks (`liveAllocations`, `liveBytes`, `isLive` — WP-4.1.1) and
 * the arena counts the blocks it handed out since its last `reset()` (`Arena.live` — WP-4.1.2).
 * The leak check is `assertNoLeaks(allocator, label?)` in `src/stdlib/memory/allocator.ts`: it
 * throws when a block is still live at the end of a test body, and the message names the count —
 * "leak check: 1 live allocation at the end of <label>". A leak is a test assertion failure, not
 * a compiler diagnostic: the 320-code catalogue has no leak code.
 *
 * Sections of the test:
 *   1. "leak check: zero live allocations at test end" — the acceptance test: a body allocates
 *      1,000 buffers from `createAllocator()` and frees every one, `liveAllocations` reads 0 and
 *      `assertNoLeaks` passes; a second body that frees all but one fails with "1 live
 *      allocation"; an arena that allocs then `reset()`s reads `Arena.live === 0`;
 *   2. "leak check: the message names the count" — one, several, and the bytes that are held;
 *   3. "leak check: realloc and the arena's own counters" — a realloc keeps the count at one
 *      block, and an arena that was not reset still has its blocks live.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertNoLeaks, createAllocator } from "../../../src/stdlib/memory/allocator.js";
import { createArena } from "../../../src/stdlib/memory/arena.js";

test("leak check: zero live allocations at test end", () => {
  // Body one: 1,000 buffers allocated and every one freed. Nothing is live at the end.
  const allocator = createAllocator();
  for (let i = 0; i < 1_000; i += 1) {
    const ptr = allocator.alloc(1 + (i % 64));
    allocator.write(ptr, [i % 256]);
    allocator.free(ptr);
  }
  assert.equal(allocator.liveAllocations, 0);
  assert.equal(allocator.liveBytes, 0);
  assertNoLeaks(allocator, "the 1,000-buffer body");

  // Body two: 1,000 buffers allocated, all but one freed. The leak check fails and says how many.
  const leaky = createAllocator();
  const ptrs: number[] = [];
  for (let i = 0; i < 1_000; i += 1) ptrs.push(leaky.alloc(1 + (i % 64)));
  for (let i = 0; i < 999; i += 1) leaky.free(ptrs[i]!);
  assert.equal(leaky.liveAllocations, 1);
  assert.throws(() => assertNoLeaks(leaky, "the leaky body"), /leak check: 1 live allocation at the end of the leaky body/);
  // Freeing the last block clears it.
  leaky.free(ptrs[999]!);
  assert.equal(leaky.liveAllocations, 0);
  assertNoLeaks(leaky, "the leaky body, after the last free");

  // An arena that allocs and then resets reads live 0; the same arena before the reset is not 0.
  const arena = createArena();
  arena.alloc(64);
  arena.alloc(32);
  assert.equal(arena.live, 2);
  arena.reset();
  assert.equal(arena.live, 0);
  assert.equal(arena.usedBytes, 0);
});

test("leak check: the message names the count and the bytes", () => {
  const allocator = createAllocator();
  const a = allocator.alloc(16);
  const b = allocator.alloc(24);

  assert.throws(() => assertNoLeaks(allocator), /leak check: 2 live allocations at the end of the test body/);
  assert.throws(() => assertNoLeaks(allocator, "body two"), /2 live allocations at the end of body two \(40 bytes\)/);

  allocator.free(a);
  let message = "";
  try {
    assertNoLeaks(allocator, "body three");
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  }
  assert.equal(message, "leak check: 1 live allocation at the end of body three (24 bytes)");

  allocator.free(b);
  assert.doesNotThrow(() => assertNoLeaks(allocator));
  assert.equal(allocator.isLive(a), false);
  assert.equal(allocator.isLive(b), false);
});

test("leak check: a realloc holds one block and a reset arena holds none", () => {
  const allocator = createAllocator();
  const ptr = allocator.alloc(8);
  allocator.write(ptr, [1, 2, 3, 4, 5, 6, 7, 8]);
  const grown = allocator.realloc(ptr, 64);
  assert.equal(allocator.liveAllocations, 1);
  assert.equal(allocator.isLive(ptr), false);
  assert.equal(allocator.isLive(grown), true);
  assert.throws(() => assertNoLeaks(allocator, "after realloc"), /1 live allocation/);
  allocator.free(grown);
  assertNoLeaks(allocator, "after realloc");

  // An arena that was not reset still holds its blocks; one reset makes it zero.
  const arena = createArena();
  arena.alloc(8);
  arena.alloc(8);
  arena.alloc(8);
  assert.equal(arena.live, 3);
  arena.reset();
  assert.equal(arena.live, 0);
  // A reset on an empty arena is a no-op and still reads 0.
  arena.reset();
  assert.equal(arena.live, 0);
});
