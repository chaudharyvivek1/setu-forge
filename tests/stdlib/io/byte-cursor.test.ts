/** WP-4.3.1 acceptance test — std.io byte cursor.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * The package's scope line: "A cursor with position, limit and a read_u8." Its acceptance line:
 * "Position advances by one."
 * Work package: WP-4.3.1 (Byte cursor).
 *
 * `Cursor` is a cursor over an in-memory `Uint8Array`: `position` (where the next read is),
 * `limit` (the first byte it may not read) and `read_u8()`, which returns the byte at `position`
 * as a `Result`: `{ tag: "ok", value: number }` or `{ tag: "err", error: IoError }`. It never
 * throws a read failure — a read at the limit is the IoError value.
 *
 * Sections of the test:
 *   1. "byte cursor: position advances by one" — the acceptance test: a cursor over an 8-byte
 *      buffer starts at position 0, read_u8() returns the first byte and position is 1;
 *   2. "byte cursor: a read at the limit is an IoError Result, not a throw" — the cursor walks to
 *      the limit and the next read is `{ tag: "err" }` with kind "out-of-range", position
 *      unchanged;
 *   3. "byte cursor: the limit caps a cursor constructed over a larger buffer" — a limit below
 *      the buffer length ends the reads early; a limit past the buffer is the buffer's length;
 *   4. "byte cursor: position, limit and remaining" — the options and the four members, and a
 *      bad argument is refused.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Cursor } from "../../../src/stdlib/io/cursor.js";

/** An 8-byte buffer with a known byte at each position. */
function eightBytes(): Uint8Array {
  return new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
}

test("byte cursor: position advances by one", () => {
  const cursor = new Cursor(eightBytes());

  assert.equal(cursor.position, 0, "a fresh cursor starts at position 0");
  assert.equal(cursor.limit, 8, "the limit of a cursor with no option is the buffer length");

  const first = cursor.read_u8();
  assert.equal(first.tag, "ok");
  if (first.tag === "ok") assert.equal(first.value, 10);
  assert.equal(cursor.position, 1, "position advances by one");

  const second = cursor.read_u8();
  assert.equal(second.tag, "ok");
  if (second.tag === "ok") assert.equal(second.value, 20);
  assert.equal(cursor.position, 2);

  // The camelCase name is the same method.
  const third = cursor.readU8();
  assert.equal(third.tag, "ok");
  if (third.tag === "ok") assert.equal(third.value, 30);
  assert.equal(cursor.position, 3);
});

test("byte cursor: a read at the limit is an IoError Result, not a throw", () => {
  const cursor = new Cursor(new Uint8Array([1, 2, 3]));

  assert.equal(cursor.read_u8().tag, "ok");
  assert.equal(cursor.read_u8().tag, "ok");
  assert.equal(cursor.read_u8().tag, "ok");
  assert.equal(cursor.position, 3, "position is at the limit");

  const past = cursor.read_u8();
  assert.equal(past.tag, "err");
  if (past.tag === "err") {
    assert.equal(past.error.kind, "out-of-range");
    assert.equal(past.error.code, "EIO");
    assert.equal(past.error.position, 3);
    assert.match(past.error.message, /past the limit/);
  }
  assert.equal(cursor.position, 3, "a failed read leaves position where it was");

  // A second read at the limit fails the same way.
  assert.equal(cursor.read_u8().tag, "err");
});

test("byte cursor: the limit caps a cursor constructed over a larger buffer", () => {
  const cursor = new Cursor(eightBytes(), { limit: 3 });

  assert.equal(cursor.position, 0);
  assert.equal(cursor.limit, 3);
  assert.equal(cursor.remaining, 3);

  for (const expected of [10, 20, 30]) {
    const read = cursor.read_u8();
    assert.equal(read.tag, "ok");
    if (read.tag === "ok") assert.equal(read.value, expected);
  }
  assert.equal(cursor.position, 3);

  const past = cursor.read_u8();
  assert.equal(past.tag, "err");
  if (past.tag === "err") assert.equal(past.error.kind, "out-of-range");

  // A limit past the end of the buffer is the buffer's length, not a read of nothing.
  const wide = new Cursor(eightBytes(), { limit: 100 });
  assert.equal(wide.limit, 8);
});

test("byte cursor: position, limit and remaining", () => {
  const cursor = new Cursor(eightBytes(), { position: 6 });
  assert.equal(cursor.position, 6);
  assert.equal(cursor.remaining, 2);

  const last = cursor.read_u8();
  assert.equal(last.tag, "ok");
  if (last.tag === "ok") assert.equal(last.value, 70);
  assert.equal(cursor.remaining, 1);
  assert.equal(cursor.read_u8().tag, "ok");
  assert.equal(cursor.remaining, 0);
  assert.equal(cursor.read_u8().tag, "err");

  // A position past the limit, a negative position and a negative or fractional limit are
  // refused at construction: the cursor would not be able to say where it is.
  assert.throws(() => new Cursor(eightBytes(), { position: 9 }), RangeError);
  assert.throws(() => new Cursor(eightBytes(), { position: -1 }), RangeError);
  assert.throws(() => new Cursor(eightBytes(), { position: 4, limit: 3 }), RangeError);
  assert.throws(() => new Cursor(eightBytes(), { limit: -1 }), RangeError);
  assert.throws(() => new Cursor(eightBytes(), { limit: 2.5 }), RangeError);
  assert.throws(() => new Cursor(eightBytes(), { position: 0.5 }), RangeError);

  // An empty buffer is a cursor whose first read is already past the limit.
  const empty = new Cursor(new Uint8Array(0));
  assert.equal(empty.position, 0);
  assert.equal(empty.limit, 0);
  assert.equal(empty.remaining, 0);
  assert.equal(empty.read_u8().tag, "err");
});
