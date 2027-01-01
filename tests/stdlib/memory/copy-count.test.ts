/** WP-4.5.4 acceptance test — copy-count test.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 4.5 "Buffer views and lifetime safety", risk high.
 * The branch mission (seed): "Views that borrow a slice of a mapping or an arena and cannot
 * outlive it, so a kernel can read weights with no copy and no unsafe code." The package's
 * scope line: "Assert zero copies in the forward pass." Its acceptance line: "Test passes on the
 * 10M model." `docs/setu-plan/03-stdlib/io.md`: "Reader, Writer, BufferedReader, copy" (Key
 * API) — `copy` is the operation this test must see zero of — and "Buffered reader is O(1) per
 * read; copy is O(n)." `docs/setu-plan/02-compiler/passes/borrow-checker.md`: "The pass never
 * accepts a program it should reject; a false acceptance is a soundness bug and has priority
 * over any other work." Work package: WP-4.5.4.
 *
 * What this test is
 * -----------------
 * A copy counter the test can read (`src/stdlib/memory/copy-count.ts`): every stdlib read that
 * allocates — `Arena.read` and `HeapAllocator.read` (both `buffer.slice`, a copy) — records a
 * copy with its call site. A view read (`bufferView(...).bytes()`, `tensorView(...).bytes()`,
 * `Arena.view`, `HeapAllocator.view`) is a `subarray` over the parent and records nothing.
 *
 * The acceptance test runs a forward pass over a mapped model's tensors through views: the
 * fixture GGUF file is written to a temp file and mapped with `mmap` (WP-4.4.1), the tensor
 * table is parsed (WP-4.4.3), each weight is a `tensorView` (WP-4.4.4) wrapped in a `bufferView`
 * (WP-4.5.1), and a test-local matvec reads the weights straight out of the mapping. The copy
 * counter stays 0 and the resulting logits match the reference run, computed from a copied
 * `Float64Array` of the same weights.
 *
 * What the zero count can and cannot show. The counter records only the calls that call
 * `recordCopy` — `Arena.read`, `HeapAllocator.read`, `HeapAllocator.realloc` and the heap growth
 * in `ensureCapacity` — and the forward pass calls none of them, so the zero count alone would
 * stay zero even if a view started copying. The evidence that the forward pass copies nothing is
 * the aliasing identity, asserted on every view it is handed: `tensor.value.bytes().buffer`,
 * `window.bytes().buffer` and `bufferView(...).bytes().buffer` are the mapping's own ArrayBuffer.
 * A copy has its own ArrayBuffer and fails that assertion (see the third test, the negative
 * case).
 *
 * The 10M model the acceptance line names is not in the repo (the brief records this): the
 * fixture below is a two-layer, 2x2-weight model built inside the test, the same way the
 * tensor-view test (WP-4.4.4) builds its one-tensor fixture. No model file is invented.
 *
 * Sections of the test:
 *   1. "copy-count: zero copies in the forward pass" — the acceptance test;
 *   2. "copy-count: an allocating read is counted" — the counter is not trivially zero: an
 *      `Arena.read` and a `HeapAllocator.read` each record a copy with their call site, and
 *      `resetCopyCount` clears it;
 *   3. "copy-count: a view aliases its parent and a copy does not" — the negative case: a view's
 *      bytes share the parent's ArrayBuffer, a `slice` copy has its own, so the aliasing
 *      assertion fails on a copy.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { mmap } from "../../../src/stdlib/io/mmap.js";
import { parseTensorTable, tensorView } from "../../../src/stdlib/io/gguf.js";
import type { GgufTensor } from "../../../src/stdlib/io/gguf.js";
import { createArena } from "../../../src/stdlib/memory/arena.js";
import { createAllocator } from "../../../src/stdlib/memory/allocator.js";
import { bufferView } from "../../../src/stdlib/memory/view.js";
import { copyCount, copySites, resetCopyCount } from "../../../src/stdlib/memory/copy-count.js";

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

/** Little-endian F32 tensor data. */
function f32Data(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((v, i) => view.setFloat32(i * 4, v, true));
  return out;
}

/** A two-tensor GGUF fixture (2x2 F32 weights each): the 24-byte header with no metadata, the
 *  tensor table, then the two tensors' data. */
function twoTensorModel(
  w1: readonly number[],
  w2: readonly number[],
): { bytes: Uint8Array; names: string[] } {
  const placeholders: GgufTensor[] = [
    { name: "blk.0.w1", dims: [2, 2], type: 0, offset: 0 },
    { name: "blk.0.w2", dims: [2, 2], type: 0, offset: 0 },
  ];
  const tableBytes = concat(placeholders.map(tensorEntry));
  const dataStart = 24 + tableBytes.length;
  const entries: GgufTensor[] = [
    { ...placeholders[0]!, offset: dataStart },
    { ...placeholders[1]!, offset: dataStart + w1.length * 4 },
  ];
  const bytes = concat([
    encoder.encode("GGUF"),
    u32(3),
    u64(entries.length), // tensor_count
    u64(0), // metadata_kv_count — no metadata section
    ...entries.map(tensorEntry),
    f32Data(w1),
    f32Data(w2),
  ]);
  return { bytes, names: entries.map((e) => e.name) };
}

/** A 2x2 matvec over 16 bytes read through a window: `bytes` is the view's subarray over the
 *  mapping (no copy), read as four little-endian float32s, row major. */
function matVec(bytes: Uint8Array, x: readonly number[]): number[] {
  const w = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [
    w.getFloat32(0, true) * x[0]! + w.getFloat32(4, true) * x[1]!,
    w.getFloat32(8, true) * x[0]! + w.getFloat32(12, true) * x[1]!,
  ];
}

/** The forward pass over the mapped model: every weight is read through a tensor view
 *  (WP-4.4.4) wrapped in a buffer view (WP-4.5.1), straight out of the mapping's bytes. */
function forwardPass(bytes: Uint8Array): number[] {
  const table = parseTensorTable(bytes);
  assert.equal(table.tag, "ok", "the fixture's tensor table parses");
  if (table.tag !== "ok") return [];

  let activations = [1, 0.5];
  for (const entry of table.value.tensors) {
    const tensor = tensorView(bytes, entry);
    assert.equal(tensor.tag, "ok", `tensor ${entry.name} is a view`);
    if (tensor.tag !== "ok") return [];
    // The tensor view is a window on the mapping too (WP-4.4.4): the same ArrayBuffer.
    const tensorBytes = tensor.value.bytes();
    assert.equal(tensorBytes.buffer, bytes.buffer, `tensor ${entry.name} aliases the mapping`);
    const window = bufferView(tensorBytes, 0, tensor.value.byteLength);
    // The view is a window on the mapping, not a copy of it.
    assert.equal(window.bytes().buffer, bytes.buffer, `${entry.name} is read from the mapping`);
    activations = matVec(window.bytes(), activations);
  }
  return activations;
}

/** The reference run: the same arithmetic over a copied `Float64Array` of the same weights. */
function referencePass(bytes: Uint8Array): number[] {
  const table = parseTensorTable(bytes);
  assert.equal(table.tag, "ok");
  if (table.tag !== "ok") return [];
  let activations = [1, 0.5];
  for (const entry of table.value.tensors) {
    const tensor = tensorView(bytes, entry);
    assert.equal(tensor.tag, "ok");
    if (tensor.tag !== "ok") return [];
    const copied = Float64Array.from({ length: 4 }, (_, i) => tensor.value.read(i));
    activations = [
      copied[0]! * activations[0]! + copied[1]! * activations[1]!,
      copied[2]! * activations[0]! + copied[3]! * activations[1]!,
    ];
  }
  return activations;
}

test("copy-count: zero copies in the forward pass", () => {
  const { bytes } = twoTensorModel([1, 2, 3, 4], [0.5, -1, 2, 0.25]);

  // The fixture is written to a temp file and mapped read-only (WP-4.4.1).
  const dir = mkdtempSync(join(tmpdir(), "setu-copy-count-"));
  const path = join(dir, "model.gguf");
  writeFileSync(path, bytes);
  try {
    const mapped = mmap(path);
    assert.equal(mapped.tag, "ok", "the fixture file maps");
    if (mapped.tag !== "ok") return;
    const mappedBytes = mapped.value.bytes();
    assert.equal(mappedBytes.tag, "ok");
    if (mappedBytes.tag !== "ok") return;
    const model = mappedBytes.value;

    // The reference logits, from a copied Float64Array of the weights.
    const reference = referencePass(model);
    assert.deepEqual(reference, [-4, 5.25]);

    // The forward pass over the mapped model through views: zero copies.
    resetCopyCount();
    const logits = forwardPass(model);
    assert.equal(copyCount(), 0, `expected 0 copies, got ${copyCount()}: ${copySites().join(", ")}`);
    assert.deepEqual(copySites(), [], "no copy call site is recorded");

    // The logits match the reference run.
    assert.deepEqual(logits, reference);

    assert.equal(mapped.value.close().tag, "ok");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("copy-count: an allocating read is counted", () => {
  resetCopyCount();
  assert.equal(copyCount(), 0);

  // An arena read is a copy (`buffer.slice`) and records its call site.
  const arena = createArena({ bytes: 128 });
  const ptr = arena.alloc(16);
  arena.write(ptr, Uint8Array.from([1, 2, 3, 4]));
  arena.read(ptr, 4);
  assert.equal(copyCount(), 1);
  assert.match(copySites()[0]!, /arena\.read/);

  // A heap allocator read is a copy too.
  const allocator = createAllocator();
  const block = allocator.alloc(16);
  allocator.write(block, Uint8Array.from([5, 6, 7, 8]));
  allocator.read(block, 4);
  assert.equal(copyCount(), 2);
  assert.match(copySites()[1]!, /allocator\.read/);

  // A view of the same block is not a copy.
  const window = bufferView(allocator.view(block, 16), 0, 16);
  assert.equal(window.bytes().buffer, allocator.view(block, 16).buffer);
  assert.equal(copyCount(), 2);

  // The counter resets.
  resetCopyCount();
  assert.equal(copyCount(), 0);
  assert.deepEqual(copySites(), []);
});

test("copy-count: a view aliases its parent and a copy does not", () => {
  // The negative case. The counter cannot see a view allocate: it only records the calls that
  // call `recordCopy`. What fails if a view allocates is the aliasing identity — a view's bytes
  // share the parent's ArrayBuffer, a copy has its own.
  resetCopyCount();
  const arena = createArena({ bytes: 128 });
  const ptr = arena.alloc(16);
  arena.write(ptr, Uint8Array.from([1, 2, 3, 4]));
  const parent = arena.view(ptr, 16);
  const window = bufferView(parent, 0, 4);

  // The view read: no copy recorded, and the bytes are the parent's own ArrayBuffer.
  assert.equal(copyCount(), 0);
  assert.equal(window.bytes().buffer, parent.buffer, "a view aliases its parent");
  assert.equal(copyCount(), 0, "a view read records no copy");

  // A copy is a new ArrayBuffer: the same identity assertion fails on it.
  const copied = parent.slice(0, 4);
  assert.notEqual(copied.buffer, parent.buffer, "a copy would fail the identity check");

  // `Arena.read` is that copy and is the one the counter does see.
  arena.read(ptr, 4);
  assert.equal(copyCount(), 1);
  assert.match(copySites()[0]!, /arena\.read/);
  resetCopyCount();
});
