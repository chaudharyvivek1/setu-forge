/** WP-4.3.3 acceptance test — std.io length-prefixed string read.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * The package's scope line: "Length-prefixed string with a length cap." Its acceptance line:
 * "A 10 MB claim is rejected."
 * Work package: WP-4.3.3 (String read).
 *
 * `Cursor.read_string(max_len?)` reads a little-endian u32 length prefix, refuses a length above
 * the cap, then reads that many bytes and decodes them as UTF-8. Every failure is an IoError
 * Result and position does not move; nothing is allocated for a refused claim.
 *
 * Sections of the test:
 *   1. "string read: a 10 MB length claim is rejected" — the acceptance test: a prefix of
 *      10 * 1024 * 1024 bytes is refused with an IoError Result, position unchanged, and no
 *      buffer is allocated for it;
 *   2. "string read: a length-prefixed UTF-8 string reads back" — the prefix and the bytes;
 *   3. "string read: a claim that runs past the limit is an IoError Result" — not a throw;
 *   4. "string read: the cap is a parameter and invalid UTF-8 is refused" — a smaller cap, and a
 *      malformed byte sequence.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Cursor, DEFAULT_STRING_MAX_LENGTH } from "../../../src/stdlib/io/cursor.js";

/** A little-endian u32 prefix followed by `body`. */
function prefixed(claim: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, claim, true);
  out.set(body, 4);
  return out;
}

const encoder = new TextEncoder();

test("string read: a 10 MB length claim is rejected", () => {
  const claim = 10 * 1024 * 1024;
  const bytes = prefixed(claim, new Uint8Array(8));
  const cursor = new Cursor(bytes);

  const result = cursor.read_string();
  assert.equal(result.tag, "err", "a 10 MB claim is an IoError Result, not a string");
  if (result.tag === "err") {
    assert.equal(result.error.kind, "out-of-range");
    assert.match(result.error.message, /10485760|length cap|cap/);
  }
  assert.equal(cursor.position, 0, "a refused claim leaves position where it was");
  assert.ok(DEFAULT_STRING_MAX_LENGTH < claim, "the default cap is below 10 MB");
});

test("string read: a length-prefixed UTF-8 string reads back", () => {
  const body = encoder.encode("hello, setu");
  const cursor = new Cursor(prefixed(body.length, body));

  const result = cursor.read_string();
  assert.equal(result.tag, "ok");
  if (result.tag === "ok") assert.equal(result.value, "hello, setu");
  assert.equal(cursor.position, 4 + body.length, "position moves past the prefix and the bytes");

  const empty = new Cursor(prefixed(0, new Uint8Array(0)));
  const none = empty.read_string();
  assert.equal(none.tag, "ok");
  if (none.tag === "ok") assert.equal(none.value, "");
});

test("string read: a claim that runs past the limit is an IoError Result", () => {
  const body = encoder.encode("short");
  const cursor = new Cursor(prefixed(100, body));

  let result: ReturnType<Cursor["read_string"]> | undefined;
  assert.doesNotThrow(() => {
    result = cursor.read_string();
  }, "a claim past the limit never throws");
  assert.equal(result?.tag, "err");
  if (result?.tag === "err") assert.equal(result.error.kind, "out-of-range");
  assert.equal(cursor.position, 0, "position does not move on a refused read");

  const noPrefix = new Cursor(new Uint8Array([1, 2]));
  assert.equal(noPrefix.read_string().tag, "err", "fewer than 4 bytes is an IoError Result");
});

test("string read: the cap is a parameter and invalid UTF-8 is refused", () => {
  const body = encoder.encode("abcdef");
  const capped = new Cursor(prefixed(body.length, body));
  const refused = capped.read_string(4);
  assert.equal(refused.tag, "err", "a claim above the given cap is refused");
  assert.equal(capped.position, 0);

  const ok = capped.read_string(6);
  assert.equal(ok.tag, "ok");
  if (ok.tag === "ok") assert.equal(ok.value, "abcdef");

  const bad = new Cursor(prefixed(2, new Uint8Array([0xff, 0xfe])));
  let invalid: ReturnType<Cursor["read_string"]> | undefined;
  assert.doesNotThrow(() => {
    invalid = bad.read_string();
  }, "invalid UTF-8 never throws");
  assert.equal(invalid?.tag, "err", "invalid UTF-8 is an IoError Result");
});
