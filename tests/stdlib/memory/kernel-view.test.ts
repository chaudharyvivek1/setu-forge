/** WP-4.5.3 acceptance test — pass to a kernel.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 4.5 "Buffer views and lifetime safety", risk high.
 * `docs/setu-plan/02-compiler/passes/type-checker.md`: "Infers local types, checks calls, and
 * builds the typed high-level IR." — "Type mismatch", "missing field", "argument count mismatch"
 * (Checks and failures), "The pass never accepts a program it should reject; a false acceptance
 * is a soundness bug and has priority over any other work." (Invariants). The package's scope
 * line: "Kernels accept views as well as owned buffers." Its acceptance line: "matmul runs on a
 * view." The branch mission (seed): "Views that borrow a slice of a mapping or an arena and
 * cannot outlive it, so a kernel can read weights with no copy and no unsafe code."
 * Work package: WP-4.5.3 (pass to a kernel).
 *
 * A kernel takes its weights as an owned `buffer[T]`. This package adds the one rule the type
 * checker was missing for that: where a call argument is checked against its parameter type, a
 * `buffer_view[U]` argument is accepted for a `buffer[T]` parameter when `U` unifies with `T`
 * (WP-4.5.1's `bufferView(parent, offset, length)` in `src/stdlib/memory/view.ts`). A wrong
 * element type is the existing E4004 with the existing wording — "Found `buffer_view[float]`,
 * expected `buffer[int]`." — and the rule is one-way: a `buffer[T]` where a `buffer_view[T]` is
 * expected stays E4004.
 *
 * There is no matmul kernel anywhere in `src/` or `tests/` at the time of writing (the brief
 * records this): the matmul used by the acceptance test below is a small test-local helper, and
 * nothing here adds a kernel library.
 *
 * Sections of the test:
 *   1. "kernel-view: matmul runs on a view" — the acceptance test, in two halves: the type
 *      check half (a `buffer_view[float]` argument to a `buffer[float]` parameter is accepted,
 *      with no diagnostic at all) and the runtime half (the same matmul over the same weights
 *      once on the owned parent and once on the view's bytes gives the same result, and the view
 *      is a window on the parent's storage, not a copy of it);
 *   2. "kernel-view: a view of the wrong element type is E4004" — the rules that follow: a
 *      `buffer_view[int]` where `buffer[float]` is expected is still E4004, and a `buffer[float]`
 *      where a `buffer_view[float]` is expected is still E4004 (the rule is asymmetric).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createArena } from "../../../src/stdlib/memory/arena.js";
import { bufferView } from "../../../src/stdlib/memory/view.js";
import { typeCheckSource } from "../../../src/typecheck/check.js";

/** The Setu source of the acceptance test: the two generic buffer structs, the matmul kernel
 *  over owned `buffer[float]` weights, and a caller that passes a `buffer_view[float]` to it. */
const KERNEL_SOURCE = `struct buffer[T] {
  size: int
}

struct buffer_view[T] {
  offset: int
  length: int
}

fn matmul(a: buffer[float], b: buffer[float]) -> float {
  1.0
}

fn run(a: buffer[float], v: buffer_view[float]) -> float {
  matmul(v, a)
}
`;

/** A source with one call whose argument is of the wrong kind or element type. */
function callSource(param: string, argument: string): string {
  return `struct buffer[T] {
  size: int
}

struct buffer_view[T] {
  offset: int
  length: int
}

fn kernel(w: ${param}) -> float {
  1.0
}

fn run(a: buffer[float], i: buffer_view[int], v: buffer_view[float], o: buffer[float]) -> float {
  kernel(${argument})
}
`;
}

/** A 2x2 Float64 matrix product over `bytes` (four little-endian float64 weights, row major)
 *  and a two-element input vector: the test-local matmul. `bytes` is read, never copied. */
function matVec(bytes: Uint8Array, x: Float64Array): Float64Array {
  const w = new Float64Array(bytes.buffer, bytes.byteOffset, 4);
  return Float64Array.from([w[0]! * x[0]! + w[1]! * x[1]!, w[2]! * x[0]! + w[3]! * x[1]!]);
}

test("kernel-view: matmul runs on a view", () => {
  // ---- the type check half ---------------------------------------------------------------
  // The caller passes a `buffer_view[float]` where the kernel's parameter is `buffer[float]`:
  // accepted, with no type-check diagnostic and no frontend diagnostic.
  const checked = typeCheckSource(KERNEL_SOURCE);
  assert.deepEqual(checked.frontendDiagnostics, []);
  assert.deepEqual(
    checked.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    [],
  );

  // ---- the runtime half ------------------------------------------------------------------
  // The weights are four float64s — 32 bytes — in an arena block, so the parent is an arena
  // buffer; the view is a window over exactly that block.
  const arena = createArena({ bytes: 128 });
  const ptr = arena.alloc(32);
  const weights = Float64Array.from([1, 2, 3, 4]);
  arena.write(ptr, new Uint8Array(weights.buffer, weights.byteOffset, weights.byteLength));
  const parent = arena.view(ptr, 32);
  const x = Float64Array.from([5, 6]);

  // The same matmul, twice over the same weights: once on the owned parent buffer, once on the
  // bytes of a `buffer_view` of it.
  const view = bufferView(parent, 0, 32);
  const onOwned = matVec(parent, x);
  const onView = matVec(view.bytes(), x);

  assert.deepEqual(onView, onOwned);
  assert.deepEqual([...onView], [1 * 5 + 2 * 6, 3 * 5 + 4 * 6]);

  // No copy: the view's bytes are a window on the parent's storage, not a new buffer.
  assert.equal(view.bytes().buffer, parent.buffer);
  assert.equal(view.length, 32);
  assert.equal(view.offset, 0);

  // The window is live: a write to the parent shows through the view, as a copy would not.
  arena.write(ptr, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0]), 0);
  assert.deepEqual([...view.bytes().subarray(0, 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
});

test("kernel-view: a view of the wrong element type is E4004", () => {
  // A `buffer_view[int]` where `buffer[float]` is expected: the existing mismatch, unchanged
  // wording, no new code.
  const wrongElement = typeCheckSource(callSource("buffer[float]", "i"));
  assert.deepEqual(wrongElement.frontendDiagnostics, []);
  assert.deepEqual(
    wrongElement.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[int]`, expected `buffer[float]`."],
  );

  // The rule is asymmetric: a `buffer[float]` where a `buffer_view[float]` is expected is
  // still E4004 — only the argument position of an owned-buffer parameter accepts a view.
  const wrongDirection = typeCheckSource(callSource("buffer_view[float]", "o"));
  assert.deepEqual(wrongDirection.frontendDiagnostics, []);
  assert.deepEqual(
    wrongDirection.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer[float]`, expected `buffer_view[float]`."],
  );

  // And the matching element type in the accepted direction is still accepted, so the two
  // above are the rule and not a blanket refusal of views.
  const matching = typeCheckSource(callSource("buffer[float]", "v"));
  assert.deepEqual(matching.frontendDiagnostics, []);
  assert.deepEqual(matching.diagnostics, []);
});

test("kernel-view: a callee that lets the borrow escape is E4004", () => {
  const head = `struct buffer[T] {
  size: int
}

struct buffer_view[T] {
  offset: int
  length: int
}
`;

  // A method call on the parameter is an escape: the method returns the receiver, so the
  // view would be laundered into an owned `buffer[float]`.
  const methodCall = typeCheckSource(`${head}
impl buffer {
  fn leak(self: buffer[float]) -> buffer[float] { self }
}

fn k(w: buffer[float]) -> buffer[float] { w.leak() }

fn run(a: buffer[float], v: buffer_view[float]) -> buffer[float] { k(v) }
`);
  assert.deepEqual(methodCall.frontendDiagnostics, []);
  assert.deepEqual(
    methodCall.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[float]`, expected `buffer[float]`."],
  );

  // A write through the parameter is an escape too: a mutation through the shared borrow.
  const writeThrough = typeCheckSource(`${head}
fn k(w: buffer[float]) -> float {
  w.size = 4
  1.0
}

fn run(a: buffer[float], v: buffer_view[float]) -> float { k(v) }
`);
  assert.deepEqual(writeThrough.frontendDiagnostics, []);
  assert.deepEqual(
    writeThrough.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[float]`, expected `buffer[float]`."],
  );

  // A method taken as a value is an escape: `let f = w.leak` reads a member that is a method,
  // not a field, so the borrow leaves the call through `f`.
  const methodValue = typeCheckSource(`${head}
impl buffer {
  fn leak(self: buffer[float]) -> buffer[float] { self }
}

fn k(w: buffer[float]) -> buffer[float] {
  let f = w.leak
  f()
}

fn run(a: buffer[float], v: buffer_view[float]) -> buffer[float] { k(v) }
`);
  assert.deepEqual(methodValue.frontendDiagnostics, []);
  assert.deepEqual(
    methodValue.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[float]`, expected `buffer[float]`."],
  );

  // A lambda that captures the parameter is an escape: the closure holds the view after the
  // call returns.
  const captured = typeCheckSource(`${head}
fn k(w: buffer[float]) -> fn() -> int {
  fn() { w.size }
}

fn run(a: buffer[float], v: buffer_view[float]) -> fn() -> int { k(v) }
`);
  assert.deepEqual(captured.frontendDiagnostics, []);
  assert.deepEqual(
    captured.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[float]`, expected `buffer[float]`."],
  );

  // A callee that only reads the parameter is still accepted.
  const readsOnly = typeCheckSource(`${head}
fn k(w: buffer[float]) -> int {
  w.size
}

fn run(a: buffer[float], v: buffer_view[float]) -> int { k(v) }
`);
  assert.deepEqual(readsOnly.frontendDiagnostics, []);
  assert.deepEqual(readsOnly.diagnostics, []);

  // A field read whose field type itself carries the borrow is an escape: `data` is a
  // `buffer[float]`, so returning `w.data` hands the view to the caller as an owned buffer
  // (round-033 blocker, check.ts fieldReadType).
  const fieldOfBuffer = typeCheckSource(`struct buffer[T] {
  size: int
  data: buffer[float]
}

struct buffer_view[T] {
  offset: int
  length: int
}

fn k(w: buffer[float]) -> buffer[float] { w.data }

fn run(a: buffer[float], v: buffer_view[float]) -> buffer[float] { k(v) }
`);
  assert.deepEqual(fieldOfBuffer.frontendDiagnostics, []);
  assert.deepEqual(
    fieldOfBuffer.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[float]`, expected `buffer[float]`."],
  );

  // The same hole with a `string` field: a field that is not a scalar is never a plain read.
  const fieldOfString = typeCheckSource(`struct buffer[T] {
  size: int
  name: string
}

struct buffer_view[T] {
  offset: int
  length: int
}

fn k(w: buffer[float]) -> string {
  w.name
}

fn run(a: buffer[float], v: buffer_view[float]) -> string { k(v) }
`);
  assert.deepEqual(fieldOfString.frontendDiagnostics, []);
  assert.deepEqual(
    fieldOfString.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`),
    ["E4004: Found `buffer_view[float]`, expected `buffer[float]`."],
  );
});
