/** WP-4.3.4 acceptance test — std.io Writer.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", "Reader, Writer, BufferedReader, copy", error type IoError, "Every function that can
 * fail returns Result, never a panic."
 * The package's scope line: "The matching write side." Its acceptance line: "Round-trip read
 * then write is byte-identical."
 * Work package: WP-4.3.4 (Writer).
 *
 * `Writer` is the mirror of `Cursor` (`src/stdlib/io/cursor.ts`): a growable byte buffer with
 * `write_u8`, `write_u16`, `write_u32`, `write_u64`, `write_f32`, `write_f64` and the
 * length-prefixed `write_string`, each appending in little-endian order.
 *
 * Sections of the test:
 *   1. "writer: round-trip read then write is byte-identical" — the acceptance test: the fields
 *      written by a Writer are read back by a Cursor and written again, and the two buffers are
 *      identical element for element; the length is the sum of the field widths;
 *   2. "writer: the buffer grows past its first capacity" — no write fails on a full buffer;
 *   3. "writer: the string is a little-endian u32 length prefix and UTF-8" — it reads back with
 *      `Cursor.read_string`;
 *   4. "writer: a bad argument is a RangeError, not a silent truncation" — a u8 above 255, a
 *      fractional u32, a negative u64 and a negative initial capacity.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Cursor } from "../../../src/stdlib/io/cursor.js";
import { Writer } from "../../../src/stdlib/io/writer.js";

/** The fields of the round-trip, written in one order and read back in the same order. */
const TEXT = "hello, setu";

test("writer: round-trip read then write is byte-identical", () => {
  const first = new Writer();
  first.write_u8(0x2a);
  first.write_u16(0x1234);
  first.write_u32(0xdeadbeef);
  first.write_u64(0x0123456789abcdefn);
  first.write_f32(1.5);
  first.write_f64(-2.25);
  first.write_string(TEXT);

  const written = first.toUint8Array();
  const widths = 1 + 2 + 4 + 8 + 4 + 8 + 4 + Buffer.byteLength(TEXT, "utf8");
  assert.equal(written.length, widths, "the buffer length is the sum of the field widths");
  assert.equal(first.length, widths, "length is the number of bytes written");

  // Read every field back with the cursor of WP-4.3.1 - WP-4.3.3.
  const cursor = new Cursor(written);
  const u8 = cursor.read_u8();
  const u16 = cursor.read_u16();
  const u32 = cursor.read_u32();
  const u64 = cursor.read_u64();
  const f32 = cursor.read_f32();
  const f64 = cursor.read_f64();
  const text = cursor.read_string();
  assert.equal(cursor.remaining, 0, "the cursor consumed exactly the bytes the writer wrote");
  for (const [name, r] of [
    ["u8", u8],
    ["u16", u16],
    ["u32", u32],
    ["u64", u64],
    ["f32", f32],
    ["f64", f64],
    ["string", text],
  ] as const) {
    assert.equal(r.tag, "ok", `${name} reads back`);
  }
  if (u8.tag === "ok") assert.equal(u8.value, 0x2a);
  if (u16.tag === "ok") assert.equal(u16.value, 0x1234);
  if (u32.tag === "ok") assert.equal(u32.value, 0xdeadbeef);
  if (u64.tag === "ok") assert.equal(u64.value, 0x0123456789abcdefn);
  if (f32.tag === "ok") assert.equal(f32.value, 1.5);
  if (f64.tag === "ok") assert.equal(f64.value, -2.25);
  if (text.tag === "ok") assert.equal(text.value, TEXT);

  // Write the values that were read back into a second writer: byte-identical.
  const second = new Writer();
  if (u8.tag === "ok") second.write_u8(u8.value);
  if (u16.tag === "ok") second.write_u16(u16.value);
  if (u32.tag === "ok") second.write_u32(u32.value);
  if (u64.tag === "ok") second.write_u64(u64.value);
  if (f32.tag === "ok") second.write_f32(f32.value);
  if (f64.tag === "ok") second.write_f64(f64.value);
  if (text.tag === "ok") second.write_string(text.value);

  const again = second.toUint8Array();
  assert.equal(again.length, written.length, "the second buffer is the same length");
  for (let i = 0; i < written.length; i += 1) {
    assert.equal(again[i], written[i], `byte ${i} is identical`);
  }
});

test("writer: the buffer grows past its first capacity", () => {
  const writer = new Writer(8);
  for (let i = 0; i < 100; i += 1) writer.write_u32(i);
  assert.equal(writer.length, 400, "a full buffer grows instead of failing");
  const bytes = writer.toUint8Array();
  const cursor = new Cursor(bytes);
  for (let i = 0; i < 100; i += 1) {
    const read = cursor.read_u32();
    assert.equal(read.tag, "ok");
    if (read.tag === "ok") assert.equal(read.value, i, `the ${i}th u32 reads back`);
  }
  assert.equal(cursor.remaining, 0);
});

test("writer: the string is a little-endian u32 length prefix and UTF-8", () => {
  const writer = new Writer();
  writer.write_string("setu");
  const bytes = writer.toUint8Array();
  assert.equal(bytes.length, 4 + 4);
  assert.equal(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true), 4);

  const cursor = new Cursor(bytes);
  const read = cursor.read_string();
  assert.equal(read.tag, "ok");
  if (read.tag === "ok") assert.equal(read.value, "setu");

  const empty = new Writer();
  empty.write_string("");
  assert.equal(empty.length, 4, "the empty string is a 4-byte zero prefix");
});

test("writer: a bad argument is a RangeError, not a silent truncation", () => {
  const writer = new Writer();
  assert.throws(() => writer.write_u8(256), RangeError);
  assert.throws(() => writer.write_u8(-1), RangeError);
  assert.throws(() => writer.write_u32(1.5), RangeError);
  assert.throws(() => writer.write_u64(-1n), RangeError);
  assert.throws(() => new Writer(-1), RangeError);
  assert.equal(writer.length, 0, "a refused write leaves the buffer unchanged");
});
