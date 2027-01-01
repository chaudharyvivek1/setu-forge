/** WP-4.5.1 acceptance test — the buffer view.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — "4.5 ..." and `docs/setu-plan/02-compiler/passes/
 * borrow-checker.md` ("Checks that references do not outlive their owners and that mutation is
 * exclusive."), `docs/setu-plan/03-stdlib/memory.md` ("Typed memory stores with retrieval
 * helpers."). The package's scope line: "buffer_view[T] with offset and length." Its acceptance
 * line: "A view reads the parent's bytes."
 * Work package: WP-4.5.1 (view type).
 *
 * A view is a window on a parent buffer: an offset and a length in bytes, and a read of the
 * parent's bytes through that window. It is not a copy — the bytes it reads are the parent's —
 * and it has no write path: the view object carries no `write` and no `set`, and the module
 * exports nothing that writes into one. An offset or length that would pass the parent's end is
 * refused with a `RangeError`, never clamped.
 *
 * Sections of the test:
 *   1. "buffer_view: a view reads the parent's bytes" — the acceptance test: a view at offset 4
 *      of length 8 reads exactly the parent's bytes 4..12, and its offset and length are the
 *      ones asked for;
 *   2. the window: `byteAt`, `bytes()`, an empty view, a view of the whole parent, and the
 *      parent's size it was taken from;
 *   3. read-only: the view is frozen, it has no write path, and the module exports none;
 *   4. no copy: the view aliases the parent's buffer, so a later write to the parent is visible
 *      through the view;
 *   5. the checks: an offset or length past the parent's end is refused, not clamped, and so is
 *      a negative, fractional or NaN offset or length;
 *   6. determinism: two views over the same parent read the same bytes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as viewModule from "../../../src/stdlib/memory/view.js";
import { bufferView } from "../../../src/stdlib/memory/view.js";

/** A parent buffer of 32 known bytes: 1, 2, ... 32. */
function parentBuffer(): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) => i + 1);
}

test("buffer_view: a view reads the parent's bytes", () => {
  const parent = parentBuffer();
  const view = bufferView(parent, 4, 8);

  // The offset and the length are the ones asked for.
  assert.equal(view.offset, 4);
  assert.equal(view.length, 8);

  // The view at offset 4 of length 8 reads exactly the parent's bytes 4..12.
  assert.deepEqual([...view.bytes()], [...parent.subarray(4, 12)]);
  assert.deepEqual([...view.bytes()], [5, 6, 7, 8, 9, 10, 11, 12]);

  // Every byte of the window is the parent's byte at that offset.
  for (let i = 0; i < view.length; i++) {
    assert.equal(view.byteAt(i), parent[4 + i]);
  }
});

test("buffer_view: the window — byteAt, bytes(), an empty view and the whole parent", () => {
  const parent = parentBuffer();

  const view = bufferView(parent, 10, 5);
  assert.deepEqual([...view.bytes()], [11, 12, 13, 14, 15]);
  assert.equal(view.parentLength, parent.length);
  assert.equal(view.byteAt(0), 11);
  assert.equal(view.byteAt(4), 15);

  // A view of the whole parent is the parent's bytes.
  const whole = bufferView(parent, 0, parent.length);
  assert.deepEqual([...whole.bytes()], [...parent]);

  // A zero-length view at the parent's end is legal and empty.
  const empty = bufferView(parent, parent.length, 0);
  assert.equal(empty.offset, parent.length);
  assert.equal(empty.length, 0);
  assert.equal(empty.bytes().length, 0);

  // A byte outside the window is refused, not read from the parent.
  assert.throws(() => view.byteAt(-1), RangeError);
  assert.throws(() => view.byteAt(5), RangeError);
  assert.throws(() => view.byteAt(1.5), RangeError);
});

test("buffer_view: the view is read-only — no write path", () => {
  const parent = parentBuffer();
  const before = [...parent];
  const view = bufferView(parent, 4, 8);

  // The view object is frozen and carries no write and no set.
  assert.ok(Object.isFrozen(view));
  assert.equal("write" in view, false);
  assert.equal("set" in view, false);
  assert.equal(typeof (view as unknown as { write?: unknown }).write, "undefined");

  // The module exports no function that writes into a view or a buffer.
  for (const name of Object.keys(viewModule)) {
    assert.doesNotMatch(name, /write|set|mutate|fill|copy/i, `the module must not export ${name}`);
  }

  // Reading the view changes nothing in the parent.
  view.bytes();
  view.byteAt(0);
  assert.deepEqual([...parent], before);

  // The read-only guarantee is the type: `bytes()` is a `Readonly<Uint8Array>`, so a write
  // through the view does not compile. `@ts-expect-error` makes the build fail if the type
  // widens back to `Uint8Array` and this line stops being an error.
  // @ts-expect-error — a `Readonly<Uint8Array>` element is not assignable
  view.bytes()[0] = 1;

  // What the type cannot stop is recorded here: the bytes are the parent's own storage (no
  // copy), so the cast write above reaches the parent's byte 4. Forbidding that is the borrow
  // checker's job (WP-4.5.2), not this module's.
  assert.equal(parent[4], 1);
});

test("buffer_view: the view aliases the parent's buffer — no copy", () => {
  const parent = parentBuffer();
  const view = bufferView(parent, 4, 8);

  assert.equal(view.bytes().buffer, parent.buffer, "the view is a window on the parent's buffer");

  // A later write to the parent is visible through the view.
  parent[5] = 0xaa;
  assert.equal(view.byteAt(1), 0xaa);
  assert.equal(view.bytes()[1], 0xaa);
});

test("buffer_view: an offset or length past the parent's end is refused, not clamped", () => {
  const parent = parentBuffer();

  assert.throws(() => bufferView(parent, 30, 4), RangeError);
  assert.throws(() => bufferView(parent, 33, 0), RangeError);
  assert.throws(() => bufferView(parent, 0, parent.length + 1), RangeError);
  assert.throws(() => bufferView(parent, parent.length + 1, 0), RangeError);
  assert.throws(() => bufferView(parent, 20, 13), RangeError);

  // The refusal names the end it passed rather than handing back a shorter window.
  assert.throws(
    () => bufferView(parent, 30, 4),
    (error: unknown) => error instanceof RangeError && /past the end/.test(error.message),
  );

  // A negative, fractional or NaN offset or length is refused too.
  assert.throws(() => bufferView(parent, -1, 4), RangeError);
  assert.throws(() => bufferView(parent, 4, -1), RangeError);
  assert.throws(() => bufferView(parent, 4.5, 4), RangeError);
  assert.throws(() => bufferView(parent, 4, 4.5), RangeError);
  assert.throws(() => bufferView(parent, Number.NaN, 4), RangeError);
  assert.throws(() => bufferView(parent, 4, Number.NaN), RangeError);
  assert.throws(() => bufferView(parent, Number.POSITIVE_INFINITY, 4), RangeError);
});

test("buffer_view: two views over the same parent read the same bytes", () => {
  const parent = parentBuffer();
  const a = bufferView(parent, 4, 8);
  const b = bufferView(parent, 4, 8);
  const c = bufferView(parent, 4, 8);

  assert.deepEqual([...a.bytes()], [...b.bytes()]);
  assert.deepEqual([...b.bytes()], [...c.bytes()]);
  assert.equal(a.offset, b.offset);
  assert.equal(a.length, b.length);

  // Overlapping views read their own window of the same parent.
  const low = bufferView(parent, 4, 8);
  const high = bufferView(parent, 8, 8);
  assert.deepEqual([...low.bytes()], [5, 6, 7, 8, 9, 10, 11, 12]);
  assert.deepEqual([...high.bytes()], [9, 10, 11, 12, 13, 14, 15, 16]);
});
