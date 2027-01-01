/** WP-4.4.2 acceptance test — std.io GGUF header parse.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/01-language/reference/primitive-types.md` — "int is 64-bit on every target".
 * The package's scope line: "Magic, version, tensor count, metadata count." Its acceptance
 * line: "Matches a reference parser."
 * Work package: WP-4.4.2 (GGUF header parse).
 *
 * The GGUF header is the first 24 bytes of the file, little-endian:
 *
 *   0..4    magic           the four ASCII bytes "GGUF"
 *   4..8    version         u32
 *   8..16   tensor_count    u64
 *   16..24  metadata_kv_count  u64
 *
 * `parseHeader(bytes)` reads those four fields through the std.io cursor (branch 4.3) and
 * returns them in an IoError Result — `{ tag: "ok", value }` / `{ tag: "err", error }`, the
 * shape std.fs and std.io already use. Nothing throws: a bad magic and a header cut short are
 * err Results.
 *
 * Sections of the test:
 *   1. "GGUF header: matches a reference parser" — the acceptance test: a hand-built 24-byte
 *      header fixture parsed by `parseHeader` equals the same four values read by a plain
 *      DataView reference parser written here, and equals the four values the fixture was
 *      built from;
 *   2. "GGUF header: a bad magic is an IoError Result, never a throw";
 *   3. "GGUF header: a header cut short is an IoError Result, never a throw" — every prefix
 *      shorter than the 24-byte header is an err Result, not a throw.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GGUF_HEADER_SIZE, GGUF_MAGIC, parseHeader } from "../../../src/stdlib/io/gguf.js";

/** The four values the fixture header was built from. */
const REFERENCE = { magic: "GGUF", version: 3, tensorCount: 291, metadataCount: 27 } as const;

/** A hand-built GGUF header fixture: the 24-byte header, little-endian, nothing else. */
function fixture(
  values: { magic?: string; version?: number; tensorCount?: number; metadataCount?: number } = {},
): Uint8Array {
  const v = { ...REFERENCE, ...values };
  const bytes = new Uint8Array(GGUF_HEADER_SIZE);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < 4; i += 1) bytes[i] = v.magic.charCodeAt(i);
  view.setUint32(4, v.version, true);
  view.setBigUint64(8, BigInt(v.tensorCount), true);
  view.setBigUint64(16, BigInt(v.metadataCount), true);
  return bytes;
}

/** The reference parser: the same four fields read straight off a DataView, no stdlib. */
function referenceParse(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let magic = "";
  for (let i = 0; i < 4; i += 1) magic += String.fromCharCode(view.getUint8(i));
  return {
    magic,
    version: view.getUint32(4, true),
    tensorCount: Number(view.getBigUint64(8, true)),
    metadataCount: Number(view.getBigUint64(16, true)),
  };
}

test("GGUF header: matches a reference parser", () => {
  const bytes = fixture();

  const result = parseHeader(bytes);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;

  const reference = referenceParse(bytes);
  assert.deepEqual(result.value, reference, "the header equals the reference parser's four values");
  assert.deepEqual(result.value, { ...REFERENCE }, "and the four values the fixture was built from");
  assert.equal(result.value.magic, GGUF_MAGIC);
  assert.equal(GGUF_HEADER_SIZE, 24, "the header is 24 bytes: 4 + 4 + 8 + 8");

  // A large count keeps all 64 bits of the u64: int is 64-bit on every target.
  const big = parseHeader(fixture({ tensorCount: 0x1_0000_0001, metadataCount: 4_000_000_000 }));
  assert.equal(big.tag, "ok");
  if (big.tag === "ok") {
    assert.equal(big.value.tensorCount, 0x1_0000_0001);
    assert.equal(big.value.metadataCount, 4_000_000_000);
  }

  // The parse does not modify the buffer it was given.
  assert.deepEqual([...bytes], [...fixture()]);
});

test("GGUF header: a bad magic is an IoError Result, never a throw", () => {
  const wrong = fixture({ magic: "GGML" });

  let result: ReturnType<typeof parseHeader>;
  assert.doesNotThrow(() => {
    result = parseHeader(wrong);
  });
  assert.equal(result!.tag, "err");
  if (result!.tag !== "err") return;
  assert.equal(result!.error.kind, "invalid");
  assert.equal(result!.error.code, "EINVAL");
  assert.match(result!.error.message, /magic/i);
  assert.match(result!.error.message, /GGML/);
});

test("GGUF header: a header cut short is an IoError Result, never a throw", () => {
  const full = fixture();
  for (let cut = 0; cut < GGUF_HEADER_SIZE; cut += 1) {
    const short = full.slice(0, cut);
    let result: ReturnType<typeof parseHeader>;
    assert.doesNotThrow(() => {
      result = parseHeader(short);
    }, `a ${cut}-byte buffer must not throw`);
    assert.equal(result!.tag, "err", `a ${cut}-byte buffer is not a full header`);
    if (result!.tag !== "err") continue;
    assert.equal(result!.error.kind, "out-of-range");
    assert.equal(result!.error.code, "EIO");
  }

  // A 20-byte buffer has the magic, the version and the tensor count but not the metadata count.
  const partial = parseHeader(full.slice(0, 20));
  assert.equal(partial.tag, "err");
  if (partial.tag === "err") assert.equal(partial.error.position, 16, "the read stopped at byte 16");
});
