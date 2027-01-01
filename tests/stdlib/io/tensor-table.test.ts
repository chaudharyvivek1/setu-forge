/** WP-4.4.3 acceptance test — std.io GGUF tensor table.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/01-language/reference/primitive-types.md` — "int is 64-bit on every target".
 * The package's scope line: "Name, dims, type, offset for every tensor." Its acceptance line:
 * "Count and names match the reference." Work package: WP-4.4.3.
 *
 * The GGUF tensor table follows the metadata key/value section that the header's
 * `metadata_kv_count` counts. Each of the `tensor_count` entries is, little-endian:
 *
 *   name    a GGUF string: u64 byte length, then that many UTF-8 bytes
 *   n_dims  u32 — how many dims follow
 *   dims    n_dims × u64
 *   type    u32 — the ggml type id as it is stored in the file
 *   offset  u64 — a byte offset into the file
 *
 * `parseTensorTable(bytes)` reads the header (WP-4.4.2), skips the metadata section, and
 * returns the entries in file order in an IoError Result — `{ tag: "ok", value }` /
 * `{ tag: "err", error }`, the shape std.fs and std.io already use. Nothing throws: a table cut
 * short and an offset past the end of the buffer are err Results.
 *
 * Sections of the test:
 *   1. "tensor table: count and names match the reference" — the acceptance test: a hand-built
 *      GGUF fixture parsed by `parseTensorTable` equals the same entries read by a plain
 *      DataView reference parser written here, and equals the entries the fixture was built
 *      from; the metadata section in front of the table is skipped, an array-valued metadata
 *      entry included;
 *   2. "tensor table: an offset past the end of the mapping is an IoError Result, never a
 *      throw";
 *   3. "tensor table: a table cut short is an IoError Result, never a throw";
 *   4. "tensor table: a file with no tensors is an empty ok table".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GGUF_HEADER_SIZE, parseTensorTable } from "../../../src/stdlib/io/gguf.js";

/** The three tensors the fixture table was built from, in file order. */
const REFERENCE_TENSORS = [
  { name: "token_embd.weight", dims: [4096, 32000], type: 1, offset: 0 },
  { name: "blk.0.attn_q.weight", dims: [4096, 4096], type: 0, offset: 64 },
  { name: "output_norm.weight", dims: [4096], type: 0, offset: 128 },
] as const;

/** The data section appended after the table, so those three offsets are inside the buffer. */
const DATA_SECTION = 1024;

const encoder = new TextEncoder();

function u32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function u64(value: number): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true);
  return bytes;
}

/** A GGUF string: a u64 byte length, then that many UTF-8 bytes. */
function ggufString(text: string): Uint8Array {
  const raw = encoder.encode(text);
  return concat([u64(raw.length), raw]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The metadata section the fixture carries in front of the tensor table:
 *  a string, a u32 and an array of three strings — the array is the one that needs the skip
 *  to walk its elements. */
function metadataSection(): Uint8Array {
  return concat([
    ggufString("general.architecture"),
    u32(8), // GGUF_TYPE_STRING
    ggufString("llama"),
    ggufString("llama.block_count"),
    u32(4), // GGUF_TYPE_UINT32
    u32(32),
    ggufString("tokenizer.ggml.tokens"),
    u32(9), // GGUF_TYPE_ARRAY
    u32(8), // ... of GGUF_TYPE_STRING
    u64(3),
    ggufString("a"),
    ggufString("b"),
    ggufString("c"),
  ]);
}

/** One tensor-table entry: name, n_dims, dims, type, offset. */
function tensorEntry(t: { name: string; dims: readonly number[]; type: number; offset: number }): Uint8Array {
  return concat([
    ggufString(t.name),
    u32(t.dims.length),
    ...t.dims.map((d) => u64(d)),
    u32(t.type),
    u64(t.offset),
  ]);
}

/** A hand-built GGUF fixture: header, metadata section, tensor table, a data section. */
function fixture(
  tensors: readonly { name: string; dims: readonly number[]; type: number; offset: number }[] = REFERENCE_TENSORS,
  dataLength = DATA_SECTION,
): Uint8Array {
  return concat([
    encoder.encode("GGUF"),
    u32(3),
    u64(tensors.length),
    u64(3), // metadata_kv_count — the three entries metadataSection() writes
    metadataSection(),
    ...tensors.map(tensorEntry),
    new Uint8Array(dataLength),
  ]);
}

/** The reference parser: the same entries read straight off a DataView, no stdlib. */
function referenceTensorTable(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = GGUF_HEADER_SIZE;
  const readString = (): string => {
    const n = Number(view.getBigUint64(p, true));
    p += 8;
    const text = new TextDecoder().decode(bytes.subarray(p, p + n));
    p += n;
    return text;
  };
  const skipValue = (type: number): void => {
    if (type === 8) {
      readString();
      return;
    }
    if (type === 9) {
      const elemType = view.getUint32(p, true);
      p += 4;
      const count = Number(view.getBigUint64(p, true));
      p += 8;
      for (let i = 0; i < count; i += 1) skipValue(elemType);
      return;
    }
    p += [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8][type] ?? 0;
  };

  const metadataCount = Number(view.getBigUint64(16, true));
  for (let i = 0; i < metadataCount; i += 1) {
    readString();
    const type = view.getUint32(p, true);
    p += 4;
    skipValue(type);
  }

  const tensorCount = Number(view.getBigUint64(8, true));
  const tensors = [];
  for (let i = 0; i < tensorCount; i += 1) {
    const name = readString();
    const nDims = view.getUint32(p, true);
    p += 4;
    const dims: number[] = [];
    for (let d = 0; d < nDims; d += 1) {
      dims.push(Number(view.getBigUint64(p, true)));
      p += 8;
    }
    const type = view.getUint32(p, true);
    p += 4;
    const offset = Number(view.getBigUint64(p, true));
    p += 8;
    tensors.push({ name, dims, type, offset });
  }
  return { count: tensors.length, tensors };
}

test("tensor table: count and names match the reference", () => {
  const bytes = fixture();

  const result = parseTensorTable(bytes);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;

  const reference = referenceTensorTable(bytes);
  assert.deepEqual(result.value, reference, "the table equals the reference parser's entries");
  assert.equal(result.value.count, 3, "three tensors, the tensor_count the header promised");
  assert.deepEqual(result.value.tensors, [...REFERENCE_TENSORS], "and the entries the fixture was built from");
  assert.deepEqual(result.value.tensors.map((t) => t.name), ["token_embd.weight", "blk.0.attn_q.weight", "output_norm.weight"]);

  // Every entry carries the four named fields — name, dims, type, offset — and no others.
  for (const tensor of result.value.tensors) {
    assert.deepEqual(Object.keys(tensor).sort(), ["dims", "name", "offset", "type"]);
  }
  assert.deepEqual(result.value.tensors[1]!.dims, [4096, 4096], "a 2-D tensor keeps both dims in order");

  // The parse does not modify the buffer it was given.
  assert.deepEqual([...bytes], [...fixture()]);
});

test("tensor table: an offset past the end of the mapping is an IoError Result, never a throw", () => {
  const past = fixture([{ name: "blk.0.attn_q.weight", dims: [4096, 4096], type: 0, offset: 999_999 }], 0);

  let result: ReturnType<typeof parseTensorTable>;
  assert.doesNotThrow(() => {
    result = parseTensorTable(past);
  });
  assert.equal(result!.tag, "err");
  if (result!.tag !== "err") return;
  assert.equal(result!.error.kind, "invalid");
  assert.equal(result!.error.code, "EINVAL");
  assert.match(result!.error.message, /offset/i);
  assert.match(result!.error.message, /999999/);
});

test("tensor table: a table cut short is an IoError Result, never a throw", () => {
  const full = fixture();
  const tableStart = full.length - DATA_SECTION - REFERENCE_TENSORS.reduce((n, t) => n + tensorEntry(t).length, 0);

  for (let cut = tableStart; cut < full.length - DATA_SECTION; cut += 7) {
    const short = full.slice(0, cut);
    let result: ReturnType<typeof parseTensorTable>;
    assert.doesNotThrow(() => {
      result = parseTensorTable(short);
    }, `a buffer cut at ${cut} must not throw`);
    assert.equal(result!.tag, "err", `a buffer cut at ${cut} is not a whole tensor table`);
    if (result!.tag !== "err") continue;
    assert.equal(result!.error.kind, "out-of-range");
    assert.equal(result!.error.code, "EIO");
  }
});

test("tensor table: a file with no tensors is an empty ok table", () => {
  const bytes = fixture([], 0);

  const result = parseTensorTable(bytes);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;
  assert.equal(result.value.count, 0);
  assert.deepEqual(result.value.tensors, []);
});

test("tensor table: a metadata array of arrays is an invalid Result, never a throw", () => {
  // 20,000 nested ARRAY levels (a u32 element type and a u64 count each). A recursive skip
  // grows the JS call stack once per level and throws RangeError out of a Result-returning
  // function; the walk must stay a loop and answer with an err value.
  const depth = 20000;
  const nested: Uint8Array[] = [];
  for (let i = 0; i < depth; i += 1) nested.push(u32(9), u64(1)); // GGUF_TYPE_ARRAY, 1 element
  const bytes = concat([
    encoder.encode("GGUF"),
    u32(3),
    u64(0), // tensor_count
    u64(1), // metadata_kv_count
    ggufString("nested.arrays"),
    u32(9), // GGUF_TYPE_ARRAY
    ...nested,
    u32(4), // GGUF_TYPE_UINT32 — a scalar at the bottom of the nest
    u32(0),
  ]);

  let thrown: unknown;
  let result: ReturnType<typeof parseTensorTable> | undefined;
  try {
    result = parseTensorTable(bytes);
  } catch (error) {
    thrown = error;
  }
  assert.equal(thrown, undefined, "parseTensorTable must not throw");
  assert.equal(result?.tag, "err");
  if (result?.tag === "err") {
    assert.equal(result.error.kind, "invalid");
    assert.equal(result.error.code, "EINVAL");
  }
});
