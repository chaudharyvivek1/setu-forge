/** WP-4.3.2 acceptance test — std.io typed reads.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * The package's scope line: "u16, u32, u64, f32, f64." Its acceptance line: "Each reads the
 * expected value." `docs/setu-plan/01-language/reference/primitive-types.md`: "int is 64-bit on
 * every target; a wider value needs bigint and a target that has it."
 * Work package: WP-4.3.2 (Typed reads).
 *
 * The cursor of WP-4.3.1 (`src/stdlib/io/cursor.ts`) gains five reads, each little-endian and
 * each advancing `position` by its width: `read_u16`, `read_u32`, `read_u64`, `read_f32`,
 * `read_f64` (camelCase aliases `readU16` ...). A read that would pass the limit is an IoError
 * Result and position does not move.
 *
 * Sections of the test:
 *   1. "typed reads: u16, u32, u64, f32, f64 read the expected value" — the acceptance test: one
 *      buffer of known little-endian bytes read in order, position after each read;
 *   2. "typed reads: a read that would pass the limit is an IoError Result" — a short buffer, a
 *      read near the end that does not fit, and position unchanged;
 *   3. "typed reads: u64 is a bigint and the small widths are numbers" — the types the values
 *      come back as, and the byte order (a big-endian buffer reads a different value).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Cursor } from "../../../src/stdlib/io/cursor.js";

/** Known little-endian bytes: u16 0x1234, u32 0x89abcdef, u64 0x0102030405060708,
 *  f32 1.5, f64 1.5 — 26 bytes. */
function knownBytes(): Uint8Array {
  return new Uint8Array([
    0x34, 0x12,
    0xef, 0xcd, 0xab, 0x89,
    0x08, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01,
    0x00, 0x00, 0xc0, 0x3f,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xf8, 0x3f,
  ]);
}

test("typed reads: u16, u32, u64, f32, f64 read the expected value", () => {
  const cursor = new Cursor(knownBytes());
  assert.equal(cursor.limit, 26);

  const u16 = cursor.read_u16();
  assert.equal(u16.tag, "ok");
  if (u16.tag === "ok") assert.equal(u16.value, 0x1234);
  assert.equal(cursor.position, 2, "u16 advances position by 2");

  const u32 = cursor.read_u32();
  assert.equal(u32.tag, "ok");
  if (u32.tag === "ok") assert.equal(u32.value, 0x89abcdef);
  assert.equal(cursor.position, 6, "u32 advances position by 4");

  const u64 = cursor.read_u64();
  assert.equal(u64.tag, "ok");
  if (u64.tag === "ok") assert.equal(u64.value, 0x0102030405060708n);
  assert.equal(cursor.position, 14, "u64 advances position by 8");

  const f32 = cursor.read_f32();
  assert.equal(f32.tag, "ok");
  if (f32.tag === "ok") assert.equal(f32.value, 1.5);
  assert.equal(cursor.position, 18, "f32 advances position by 4");

  const f64 = cursor.read_f64();
  assert.equal(f64.tag, "ok");
  if (f64.tag === "ok") assert.equal(f64.value, 1.5);
  assert.equal(cursor.position, 26, "f64 advances position by 8");
  assert.equal(cursor.remaining, 0);

  // The camelCase names are the same methods.
  const again = new Cursor(knownBytes());
  assert.equal(again.readU16().tag, "ok");
  assert.equal(again.readU32().tag, "ok");
  assert.equal(again.readU64().tag, "ok");
  assert.equal(again.readF32().tag, "ok");
  assert.equal(again.readF64().tag, "ok");
  assert.equal(again.position, 26);
});

test("typed reads: a read that would pass the limit is an IoError Result", () => {
  const cursor = new Cursor(new Uint8Array([0x34, 0x12, 0x56]));

  // Three bytes left after the u16: a u32 does not fit, and position does not move.
  assert.equal(cursor.read_u16().tag, "ok");
  assert.equal(cursor.position, 2);

  const u32 = cursor.read_u32();
  assert.equal(u32.tag, "err");
  if (u32.tag === "err") {
    assert.equal(u32.error.kind, "out-of-range");
    assert.equal(u32.error.code, "EIO");
    assert.equal(u32.error.position, 2);
    assert.match(u32.error.message, /past the limit/);
  }
  assert.equal(cursor.position, 2, "a failed read leaves position where it was");

  for (const read of [
    cursor.read_u16(),
    cursor.read_u64(),
    cursor.read_f32(),
    cursor.read_f64(),
  ]) {
    assert.equal(read.tag, "err");
    if (read.tag === "err") assert.equal(read.error.kind, "out-of-range");
  }
  assert.equal(cursor.position, 2);

  // A limit below the buffer ends the typed reads too.
  const capped = new Cursor(knownBytes(), { limit: 4 });
  assert.equal(capped.read_u16().tag, "ok");
  assert.equal(capped.read_u16().tag, "ok");
  assert.equal(capped.read_u16().tag, "err", "the limit caps a u16 that would cross it");

  // An empty cursor is already past the limit.
  const empty = new Cursor(new Uint8Array(0));
  assert.equal(empty.read_u16().tag, "err");
  assert.equal(empty.read_f64().tag, "err");
});

test("typed reads: u64 is a bigint and the small widths are numbers", () => {
  const cursor = new Cursor(knownBytes());
  cursor.read_u16();
  const u32 = cursor.read_u32();
  const u64 = cursor.read_u64();
  assert.equal(u32.tag, "ok");
  assert.equal(u64.tag, "ok");
  if (u32.tag === "ok") assert.equal(typeof u32.value, "number");
  if (u64.tag === "ok") {
    assert.equal(typeof u64.value, "bigint");
    assert.equal(u64.value, 72623859790382856n, "0x0102030405060708 is exact as a bigint");
  }

  // Byte order: the same bytes big-endian are a different value, so the reads are little-endian.
  const bigEndian = new Cursor(new Uint8Array([0x12, 0x34]));
  const value = bigEndian.read_u16();
  assert.equal(value.tag, "ok");
  if (value.tag === "ok") assert.equal(value.value, 0x3412);
});
