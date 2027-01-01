/** WP-5.3.1 acceptance test — the row-split matmul (std.num).
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. The branch
 * mission (seed): "Split the output rows of matmul across the pool, with the same numeric
 * result as the single-threaded kernel." This package's scope line: "Divide rows across
 * workers." Its acceptance line: "Same output as single-thread." This package's brief
 * (`ops/briefs/WP-5.3.1.md`): `src/stdlib/num/matmul.ts` — the row-split matmul over the
 * WP-5.2.1 pool, the single-threaded kernel kept beside it as the reference.
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "The body may only write to
 * distinct indices; a shared write is rejected by the checker" — one worker owns each output
 * row (E6021). `docs/setu-plan/03-stdlib/sync.md`: error type LockError, "Every function that
 * can fail returns Result, never a panic." Work package: WP-5.3.1.
 *
 * What this test is
 * -----------------
 * `matrix(rows, cols, data)` -> `Result<Matrix, LockError>`; `matmul(a, b)` -> the
 * single-threaded reference kernel; `matmulRowSplit(a, b, pool, options?)` -> the same product
 * with the output rows divided across the pool's workers, one contiguous band of rows per task
 * and each row written by exactly one worker.
 *
 * Sections of the test:
 *   1. "row split: same output as single-thread" — the acceptance test: small ints, the
 *      parallel row-split kernel matches the single-threaded kernel and a hand-computed
 *      reference element for element; a mismatched shape is an `invalid` LockError Result,
 *      never a throw;
 *   2. "row split: floats match the single-threaded kernel" — an f64 matmul is bit-identical
 *      to the reference kernel and to a hand-computed element;
 *   3. "row split: every output row is written exactly once (E6021)" — a caller-supplied
 *      shared row-write counter has count 1 for every output row and 0 for no row;
 *   4. "row split: a 1-row matrix works and the result is identical run to run" — a 1-row
 *      matrix splits over a pool of 4, and repeated runs (and a pool of 1) give the same bytes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { matmul, matmulRowSplit, matrix } from "../../../src/stdlib/num/matmul.js";
import { Pool } from "../../../src/stdlib/sync/pool.js";

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

/** The product of two matrices, computed in the test itself: the hand reference. */
function handMatmul(a: number[][], b: number[][]): number[] {
  const rows = a.length;
  const inner = b.length;
  const cols = b[0]!.length;
  const out: number[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let k = 0; k < inner; k++) sum += a[i]![k]! * b[k]![j]!;
      out.push(sum);
    }
  }
  return out;
}

test("row split: same output as single-thread", () => {
  // A 4x3 times a 3x3 of small ints.
  const aData = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const bData = [1, 0, 2, 0, 1, 0, 1, 1, 1];
  const a = unwrap(matrix(4, 3, aData), "matrix A");
  const b = unwrap(matrix(3, 3, bData), "matrix B");

  // Hand-computed: [[4,5,5],[10,11,14],[16,17,23],[22,23,32]].
  const reference = [4, 5, 5, 10, 11, 14, 16, 17, 23, 22, 23, 32];
  assert.deepEqual(reference, handMatmul(
    [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]],
    [[1, 0, 2], [0, 1, 0], [1, 1, 1]],
  ));

  const serial = unwrap(matmul(a, b), "matmul (single-thread)");
  assert.equal(serial.rows, 4);
  assert.equal(serial.cols, 3);
  assert.deepEqual(Array.from(serial.data), reference);

  const pool = unwrap(Pool.new(4), "Pool.new(4)");
  try {
    const parallel = unwrap(matmulRowSplit(a, b, pool), "matmulRowSplit");
    assert.equal(parallel.rows, 4);
    assert.equal(parallel.cols, 3);
    assert.equal(parallel.data.length, 12);
    assert.deepEqual(Array.from(parallel.data), reference, "row split: same output as single-thread");

    // A mismatched shape is an `invalid` LockError Result, never a throw.
    const wrong = unwrap(matrix(4, 2, [1, 2, 3, 4, 5, 6, 7, 8]), "matrix wrong");
    const bad = matmulRowSplit(a, wrong, pool);
    assert.equal(bad.tag, "err");
    if (bad.tag === "err") {
      assert.equal(bad.error.kind, "invalid");
      assert.equal(bad.error.code, "ELOCK");
    }
    const badSerial = matmul(a, wrong);
    assert.equal(badSerial.tag, "err");
  } finally {
    pool.shutdown();
  }
});

test("row split: floats match the single-threaded kernel", () => {
  // A 4x5 times a 5x4 of f64 values, deterministic and not exactly representable in binary.
  const rows = 4;
  const inner = 5;
  const cols = 4;
  const aData: number[] = [];
  const bData: number[] = [];
  for (let i = 0; i < rows * inner; i++) aData.push(Math.sin(i + 1) * 1.5 + i * 0.1);
  for (let i = 0; i < inner * cols; i++) bData.push(Math.cos(i + 1) * 0.75 - i * 0.05);
  const a = unwrap(matrix(rows, inner, aData), "matrix A");
  const b = unwrap(matrix(inner, cols, bData), "matrix B");

  const serial = unwrap(matmul(a, b), "matmul (single-thread)");

  const pool = unwrap(Pool.new(3), "Pool.new(3)");
  try {
    const parallel = unwrap(matmulRowSplit(a, b, pool), "matmulRowSplit");
    assert.equal(parallel.data.length, rows * cols);
    for (let i = 0; i < rows * cols; i++) {
      assert.ok(Object.is(parallel.data[i], serial.data[i]),
        `element ${i}: parallel ${parallel.data[i]} !== single-thread ${serial.data[i]}`);
    }
    // The hand-computed reference for element [0][0] and [3][2].
    const hand = handMatmul(
      Array.from({ length: rows }, (_, i) => aData.slice(i * inner, (i + 1) * inner)),
      Array.from({ length: inner }, (_, k) => bData.slice(k * cols, (k + 1) * cols)),
    );
    assert.ok(Object.is(parallel.data[0], hand[0]));
    assert.ok(Object.is(parallel.data[3 * cols + 2], hand[3 * cols + 2]));
  } finally {
    pool.shutdown();
  }
});

test("row split: every output row is written exactly once (E6021)", () => {
  // parallel-for.md (LANG-084): "The body may only write to distinct indices; a shared write is
  // rejected by the checker" — one worker owns each output row.
  const rows = 7;
  const inner = 3;
  const cols = 2;
  const a = unwrap(matrix(rows, inner, Array.from({ length: rows * inner }, (_, i) => (i % 5) + 1)), "matrix A");
  const b = unwrap(matrix(inner, cols, Array.from({ length: inner * cols }, (_, i) => (i % 3) + 1)), "matrix B");
  const rowWrites = new Int32Array(new SharedArrayBuffer(4 * rows));

  const pool = unwrap(Pool.new(4), "Pool.new(4)");
  try {
    const parallel = unwrap(matmulRowSplit(a, b, pool, { rowWrites }), "matmulRowSplit");
    const serial = unwrap(matmul(a, b), "matmul (single-thread)");
    assert.deepEqual(Array.from(parallel.data), Array.from(serial.data));
    for (let i = 0; i < rows; i++) {
      assert.equal(Atomics.load(rowWrites, i), 1, `output row ${i} was written ${Atomics.load(rowWrites, i)} times`);
    }
    const total = rowWrites.reduce((sum, n) => sum + n, 0);
    assert.equal(total, rows, "every write went to one of the output rows, and only once each");

    // A row-write counter that is not one int32 per output row is an `invalid` Result.
    const bad = matmulRowSplit(a, b, pool, { rowWrites: new Int32Array(new SharedArrayBuffer(4 * (rows - 1))) });
    assert.equal(bad.tag, "err");
  } finally {
    pool.shutdown();
  }
});

test("row split: a 1-row matrix works and the result is identical run to run", () => {
  const a = unwrap(matrix(1, 3, [2, 3, 4]), "matrix A (1 row)");
  const b = unwrap(matrix(3, 2, [1, 5, 2, 6, 3, 7]), "matrix B");
  // Hand-computed: [2*1+3*2+4*3, 2*5+3*6+4*7] = [20, 56].
  assert.deepEqual([20, 56], handMatmul([[2, 3, 4]], [[1, 5], [2, 6], [3, 7]]));

  const pool = unwrap(Pool.new(4), "Pool.new(4)");
  try {
    const first = unwrap(matmulRowSplit(a, b, pool), "matmulRowSplit (1 row)");
    assert.deepEqual(Array.from(first.data), [20, 56]);

    const again = unwrap(matmulRowSplit(a, b, pool), "matmulRowSplit (1 row, again)");
    assert.deepEqual(Array.from(again.data), Array.from(first.data), "identical run to run");
  } finally {
    pool.shutdown();
  }

  // A pool of 1 worker and a pool of 4 give the same bytes as the single-threaded kernel.
  const rows = 6;
  const inner = 4;
  const cols = 3;
  const m = unwrap(matrix(rows, inner, Array.from({ length: rows * inner }, (_, i) => Math.sin(i) + 1)), "matrix M");
  const n = unwrap(matrix(inner, cols, Array.from({ length: inner * cols }, (_, i) => Math.cos(i) - 0.5)), "matrix N");
  const serial = unwrap(matmul(m, n), "matmul (single-thread)");
  for (const size of [1, 4]) {
    const p = unwrap(Pool.new(size), `Pool.new(${size})`);
    try {
      const out = unwrap(matmulRowSplit(m, n, p), `matmulRowSplit (pool of ${size})`);
      assert.deepEqual(Array.from(out.data), Array.from(serial.data), `pool of ${size}: same output as single-thread`);
    } finally {
      p.shutdown();
    }
  }
});
