/** WP-4.4.4 acceptance test — std.io GGUF tensor view.
 *
 * Plan: `docs/setu-plan/03-stdlib/io.md` — "Streams, readers, writers, buffering and file
 * handles", error type IoError, "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/01-language/reference/primitive-types.md` — "int is 64-bit on every target".
 * The package's scope line: "A typed view over one tensor's bytes." Its acceptance line:
 * "A weight read matches the reference value." Work package: WP-4.4.4.
 *
 * `tensorView(bytes, entry)` takes one entry of the tensor table (WP-4.4.3) — name, dims,
 * type, offset — and returns an IoError Result holding a view over the tensor's slice at
 * `entry.offset`:
 *
 *   { tag: "ok", value: TensorView }    the typed view over the tensor's bytes
 *   { tag: "err", error: IoError }      the view does not fit, or the type is not one it reads
 *
 * The view is over the same buffer — `bytes()` is a subarray of `bytes`, so no copy of the
 * weights is made. Its `length` is the element count, the product of the tensor's dims, and
 * `read(i)` returns element i as a little-endian number at the tensor's ggml type (0 = F32,
 * 1 = F16).
 *
 * Sections of the test:
 *   1. "tensor view: a weight read matches the reference value" — the acceptance test: a
 *      fixture tensor holds known little-endian F32 values; the view is taken from the tensor
 *      table entry; its length equals the element count and reading element i returns the
 *      reference value; a view whose offset+length passes the end of the mapping returns an
 *      IoError Result, never a throw;
 *   2. "tensor view: a view past the end of the mapping is an IoError Result, never a throw";
 *   3. "tensor view: a type the view cannot read is an IoError Result, never a throw";
 *   4. "tensor view: F16 elements read as half floats";
 *   5. "tensor view: the view aliases the mapping — no copy of the weights".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseTensorTable, tensorView } from "../../../src/stdlib/io/gguf.js";
import type { GgufTensor } from "../../../src/stdlib/io/gguf.js";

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

/** A GGUF string: a u64 byte length, then that many UTF-8 bytes. */
function ggufString(text: string): Uint8Array {
  const raw = encoder.encode(text);
  return concat([u64(raw.length), raw]);
}

/** One tensor-table entry: name, n_dims, dims, type, offset. */
function tensorEntry(t: GgufTensor): Uint8Array {
  return concat([
    ggufString(t.name),
    u32(t.dims.length),
    ...t.dims.map((d) => u64(d)),
    u32(t.type),
    u64(t.offset),
  ]);
}

/** The tensor data of the fixture: little-endian F32 values. */
function f32Data(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return out;
}

/** The tensor data of the fixture: little-endian F16 bit patterns. */
function f16Data(bits: readonly number[]): Uint8Array {
  const out = new Uint8Array(bits.length * 2);
  const view = new DataView(out.buffer);
  bits.forEach((b, i) => view.setUint16(i * 2, b, true));
  return out;
}

/** A one-tensor GGUF fixture: the 24-byte header with no metadata, the tensor table and the
 *  tensor's data. The entry's offset is where the data actually starts. */
function fixture(
  name: string,
  dims: readonly number[],
  type: number,
  data: Uint8Array,
): { bytes: Uint8Array; entry: GgufTensor } {
  const placeholder: GgufTensor = { name, dims, type, offset: 0 };
  const offset = 24 + tensorEntry(placeholder).length;
  const entry: GgufTensor = { name, dims, type, offset };
  const bytes = concat([
    encoder.encode("GGUF"),
    u32(3),
    u64(1), // tensor_count
    u64(0), // metadata_kv_count — no metadata section
    tensorEntry(entry),
    data,
  ]);
  return { bytes, entry };
}

test("tensor view: a weight read matches the reference value", () => {
  const reference = [1.5, -2.25, 3.5, 0.125];
  const { bytes, entry } = fixture("blk.0.attn_norm.weight", [4], 0, f32Data(reference));

  // The entry the view is taken from is the one the tensor table parses (WP-4.4.3).
  const table = parseTensorTable(bytes);
  assert.equal(table.tag, "ok");
  if (table.tag !== "ok") return;
  assert.deepEqual(table.value.tensors[0], entry);

  const result = tensorView(bytes, table.value.tensors[0]!);
  assert.equal(result.tag, "ok", "a tensor inside the mapping is an ok view");
  if (result.tag !== "ok") return;

  const view = result.value;
  assert.equal(view.length, 4, "the length is the element count, the product of the dims");
  assert.equal(view.name, "blk.0.attn_norm.weight");
  assert.equal(view.type, 0);
  assert.deepEqual(view.dims, [4]);
  assert.equal(view.offset, entry.offset, "the view starts at the entry's offset");
  assert.equal(view.elementSize, 4);
  assert.equal(view.byteLength, 16);

  for (let i = 0; i < reference.length; i += 1) {
    assert.equal(view.read(i), reference[i], `element ${i} reads the reference value`);
  }

  // A second tensor shape: 2-D, read by linear index in the order the bytes are laid out.
  const matrix = [1, 2, 3, 4, 5, 6];
  const twoD = fixture("blk.0.attn_q.weight", [3, 2], 0, f32Data(matrix));
  const view2 = tensorView(twoD.bytes, twoD.entry);
  assert.equal(view2.tag, "ok");
  if (view2.tag !== "ok") return;
  assert.equal(view2.value.length, 6, "3 × 2 elements");
  assert.deepEqual(
    Array.from({ length: view2.value.length }, (_, i) => view2.value.read(i)),
    matrix,
  );

  // A view whose offset+length passes the end of the mapping is an IoError Result, never a throw.
  const tooLong: GgufTensor = { ...entry, dims: [1_000_000] };
  let past: ReturnType<typeof tensorView>;
  assert.doesNotThrow(() => {
    past = tensorView(bytes, tooLong);
  });
  assert.equal(past!.tag, "err");
  if (past!.tag !== "err") return;
  assert.equal(past!.error.kind, "out-of-range");
  assert.equal(past!.error.code, "EIO");
  assert.match(past!.error.message, /blk\.0\.attn_norm\.weight/);
  assert.match(past!.error.message, /past the end/);

  // The buffer is not modified by taking a view or reading it.
  assert.deepEqual([...bytes], [...fixture("blk.0.attn_norm.weight", [4], 0, f32Data(reference)).bytes]);
});

test("tensor view: a view past the end of the mapping is an IoError Result, never a throw", () => {
  const { bytes, entry } = fixture("output_norm.weight", [4], 0, f32Data([1, 2, 3, 4]));

  // An offset inside the mapping whose tensor would run off the end.
  const straddle: GgufTensor = { ...entry, offset: bytes.length - 4, dims: [4] };
  let result: ReturnType<typeof tensorView>;
  assert.doesNotThrow(() => {
    result = tensorView(bytes, straddle);
  });
  assert.equal(result!.tag, "err");
  if (result!.tag !== "err") return;
  assert.equal(result!.error.kind, "out-of-range");
  assert.equal(result!.error.code, "EIO");
  assert.equal(result!.error.position, straddle.offset);

  // An offset at or past the end of the mapping is refused too.
  for (const offset of [bytes.length, bytes.length + 64]) {
    let far: ReturnType<typeof tensorView>;
    assert.doesNotThrow(() => {
      far = tensorView(bytes, { ...entry, offset });
    });
    assert.equal(far!.tag, "err", `offset ${offset} is past the ${bytes.length}-byte buffer`);
    if (far!.tag !== "err") continue;
    assert.equal(far!.error.kind, "out-of-range");
    assert.equal(far!.error.code, "EIO");
  }

  // A negative or fractional offset is a bad argument: an invalid IoError, not a throw.
  for (const offset of [-1, 1.5, Number.NaN]) {
    let bad: ReturnType<typeof tensorView>;
    assert.doesNotThrow(() => {
      bad = tensorView(bytes, { ...entry, offset });
    });
    assert.equal(bad!.tag, "err", `offset ${offset} is not a byte offset`);
    if (bad!.tag !== "err") continue;
    assert.equal(bad!.error.kind, "invalid");
    assert.equal(bad!.error.code, "EINVAL");
  }
});

test("tensor view: a type the view cannot read is an IoError Result, never a throw", () => {
  const { bytes, entry } = fixture("blk.0.ffn_down.weight", [4], 2, new Uint8Array(32)); // type 2 = Q4_0

  let result: ReturnType<typeof tensorView>;
  assert.doesNotThrow(() => {
    result = tensorView(bytes, entry);
  });
  assert.equal(result!.tag, "err");
  if (result!.tag !== "err") return;
  assert.equal(result!.error.kind, "invalid");
  assert.equal(result!.error.code, "EINVAL");
  assert.match(result!.error.message, /type 2/);
  assert.match(result!.error.message, /F32/);
});

test("tensor view: F16 elements read as half floats", () => {
  // 0x3C00 = 1.0, 0xBC00 = -1.0, 0x0000 = 0.0, 0x4000 = 2.0, 0x3E00 = 1.5
  const bits = [0x3c00, 0xbc00, 0x0000, 0x4000, 0x3e00];
  const { bytes, entry } = fixture("token_embd.weight", [5], 1, f16Data(bits));

  const result = tensorView(bytes, entry);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;
  assert.equal(result.value.elementSize, 2);
  assert.equal(result.value.length, 5);
  assert.deepEqual(
    Array.from({ length: 5 }, (_, i) => result.value.read(i)),
    [1, -1, 0, 2, 1.5],
  );
});

test("tensor view: the view aliases the mapping — no copy of the weights", () => {
  const { bytes, entry } = fixture("blk.0.attn_k.weight", [4], 0, f32Data([1.5, 2.5, 3.5, 4.5]));

  const result = tensorView(bytes, entry);
  assert.equal(result.tag, "ok");
  if (result.tag !== "ok") return;

  const slice = result.value.bytes();
  assert.equal(slice.buffer, bytes.buffer, "the same ArrayBuffer: no copy of the weights");
  assert.equal(slice.byteOffset, bytes.byteOffset + entry.offset);
  assert.equal(slice.length, result.value.byteLength);
  assert.deepEqual([...slice], [...bytes.subarray(entry.offset, entry.offset + 16)]);

  // A write through the mapping is seen by the view: it is the same memory, not a copy.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setFloat32(entry.offset, 9.5, true);
  assert.equal(result.value.read(0), 9.5, "the view reads the bytes it aliases");

  // An index outside the view is a programming error, the RangeError the cursor also raises.
  assert.throws(() => result.value.read(4), RangeError);
  assert.throws(() => result.value.read(-1), RangeError);
});
