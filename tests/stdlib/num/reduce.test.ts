/** WP-5.3.3 acceptance test — the parallel reduction (std.num).
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. This package's
 * scope line: "Parallel dot products for vector-matrix." Its acceptance line: "Parity within
 * 1e-5." This package's brief (`ops/briefs/WP-5.3.3.md`): `src/stdlib/num/reduce.ts` — the
 * parallel dot product and the vector-matrix (matrix x vector) reduction over the WP-5.2.1
 * pool, the single-threaded kernel kept beside it as the reference.
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "The body may only write
 * to distinct indices; a shared write is rejected by the checker" (E6021) — each worker sums
 * its own partial and the partials are summed after the join, never into one shared
 * accumulator. `docs/setu-plan/03-stdlib/sync.md`: error type LockError, "Every function that
 * can fail returns Result, never a panic." Work package: WP-5.3.3.
 *
 * What this test is
 * -----------------
 * `vector(length, data?)` -> `Result<Vector, LockError>`; `dot(a, b)` -> the single-threaded
 * reference dot product; `dotParallel(a, b, pool)` -> the same dot product with the elements
 * split into one contiguous band per worker and the per-worker partials summed after the join;
 * `matVec(m, v)` -> the single-threaded matrix x vector reference; `matVecParallel(m, v, pool)`
 * -> the same product with the output rows split across the pool's workers, one row per dot
 * product written by exactly one worker.
 *
 * Sections of the test:
 *   1. "parallel reduction: parity within 1e-5" — the acceptance test: small ints are exact,
 *      then floats agree with the single-threaded kernel to within 1e-5, for the dot product
 *      and the matrix x vector kernel, at 1, 2 and 4 workers;
 *   2. "parallel reduction: the same input twice gives the same result" — determinism, run to
 *      run, at each worker count;
 *   3. "parallel reduction: empty and 1-element vectors, more workers than rows" — the edges;
 *   4. "parallel reduction: a bad argument is an invalid LockError Result, never a throw".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { matrix } from "../../../src/stdlib/num/matmul.js";
import { dot, dotParallel, matVec, matVecParallel, vector } from "../../../src/stdlib/num/reduce.js";
import { Pool } from "../../../src/stdlib/sync/pool.js";

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

/** A fixed f64 fixture: `n` values from a deterministic sine/cosine mix (not exact in binary). */
function floats(n: number, phase: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.sin((i + 1) * phase) * 1.5 + 0.1 * i);
  return out;
}

test("parallel reduction: parity within 1e-5", () => {
  // Small ints first: exact, at 1, 2 and 4 workers.
  const intA = [1, 2, 3, 4, 5, 6, 7, 8];
  const intB = [8, 7, 6, 5, 4, 3, 2, 1];
  const a = unwrap(vector(8, intA), "vector A");
  const b = unwrap(vector(8, intB), "vector B");
  // Hand-computed: 8 + 14 + 18 + 20 + 20 + 18 + 14 + 8 = 120.
  assert.equal(unwrap(dot(a, b), "dot (single-thread)"), 120);

  // A 6x4 matrix of small ints and a 4-element vector: out[i] = dot(row i, v).
  const mData = [1, 0, 2, 1, 0, 1, 1, 0, 2, 1, 0, 1, 1, 1, 1, 1, 0, 2, 1, 2, 3, 1, 0, 1];
  const vData = [1, 2, 3, 4];
  const m = unwrap(matrix(6, 4, mData), "matrix M");
  const v = unwrap(vector(4, vData), "vector v");
  // Hand-computed: row 0: 1+0+6+4 = 11; row 1: 0+2+3+0 = 5; row 2: 2+2+0+4 = 8;
  // row 3: 1+2+3+4 = 10; row 4: 0+4+3+8 = 15; row 5: 3+2+0+4 = 9.
  assert.deepEqual(Array.from(unwrap(matVec(m, v), "matVec (single-thread)").data), [11, 5, 8, 10, 15, 9]);

  for (const workers of [1, 2, 4]) {
    const pool = unwrap(Pool.new(workers), `Pool.new(${workers})`);
    try {
      assert.equal(unwrap(dotParallel(a, b, pool), `dotParallel(${workers})`), 120, `ints exact at ${workers} workers`);
      assert.deepEqual(
        Array.from(unwrap(matVecParallel(m, v, pool), `matVecParallel(${workers})`).data),
        [11, 5, 8, 10, 15, 9],
        `ints exact at ${workers} workers`,
      );
    } finally {
      pool.shutdown();
    }
  }

  // Then floats: parity within 1e-5 against the single-threaded kernel.
  const n = 24;
  const fa = unwrap(vector(n, floats(n, 1)), "vector fa");
  const fb = unwrap(vector(n, floats(n, 2)), "vector fb");
  const serialDot = unwrap(dot(fa, fb), "dot (single-thread)");

  const rows = 7;
  const cols = 5;
  const fm = unwrap(matrix(rows, cols, floats(rows * cols, 3)), "matrix fm");
  const fv = unwrap(vector(cols, floats(cols, 4)), "vector fv");
  const serialVec = unwrap(matVec(fm, fv), "matVec (single-thread)").data;

  for (const workers of [1, 2, 4]) {
    const pool = unwrap(Pool.new(workers), `Pool.new(${workers})`);
    try {
      const parallelDot = unwrap(dotParallel(fa, fb, pool), `dotParallel(${workers})`);
      assert.ok(
        Math.abs(parallelDot - serialDot) <= 1e-5,
        `dot parity within 1e-5 at ${workers} workers: ${parallelDot} vs ${serialDot}`,
      );

      const parallelVec = unwrap(matVecParallel(fm, fv, pool), `matVecParallel(${workers})`).data;
      assert.equal(parallelVec.length, rows);
      for (let i = 0; i < rows; i++) {
        assert.ok(
          Math.abs(parallelVec[i]! - serialVec[i]!) <= 1e-5,
          `matVec parity within 1e-5 at row ${i}, ${workers} workers: ${parallelVec[i]} vs ${serialVec[i]}`,
        );
      }
    } finally {
      pool.shutdown();
    }
  }
});

test("parallel reduction: the same input twice gives the same result", () => {
  const n = 32;
  const fa = unwrap(vector(n, floats(n, 5)), "vector fa");
  const fb = unwrap(vector(n, floats(n, 6)), "vector fb");
  const fm = unwrap(matrix(9, 4, floats(36, 7)), "matrix fm");
  const fv = unwrap(vector(4, floats(4, 8)), "vector fv");

  for (const workers of [1, 2, 4]) {
    const pool = unwrap(Pool.new(workers), `Pool.new(${workers})`);
    try {
      const firstDot = unwrap(dotParallel(fa, fb, pool), "dotParallel first");
      const secondDot = unwrap(dotParallel(fa, fb, pool), "dotParallel second");
      assert.equal(firstDot, secondDot, `dot is the same twice at ${workers} workers`);

      const firstVec = Array.from(unwrap(matVecParallel(fm, fv, pool), "matVecParallel first").data);
      const secondVec = Array.from(unwrap(matVecParallel(fm, fv, pool), "matVecParallel second").data);
      assert.deepEqual(secondVec, firstVec, `matVec is the same twice at ${workers} workers`);
    } finally {
      pool.shutdown();
    }
  }
});

test("parallel reduction: empty and 1-element vectors, more workers than rows", () => {
  const pool = unwrap(Pool.new(4), "Pool.new(4)");
  try {
    // Empty vector: the dot product of nothing is 0, and a 0-row matrix x empty vector is empty.
    const empty = unwrap(vector(0), "vector(0)");
    assert.equal(unwrap(dot(empty, empty), "dot empty"), 0);
    assert.equal(unwrap(dotParallel(empty, empty, pool), "dotParallel empty"), 0);
    const noRows = unwrap(matrix(0, 0), "matrix(0, 0)");
    assert.deepEqual(Array.from(unwrap(matVec(noRows, empty), "matVec empty").data), []);
    assert.deepEqual(Array.from(unwrap(matVecParallel(noRows, empty, pool), "matVecParallel empty").data), []);

    // A 0-column matrix x an empty vector: one zero per row, never a crash.
    const zeroCols = unwrap(matrix(3, 0), "matrix(3, 0)");
    assert.deepEqual(Array.from(unwrap(matVecParallel(zeroCols, empty, pool), "matVecParallel 3x0").data), [0, 0, 0]);

    // 1-element vector.
    const one = unwrap(vector(1, [3]), "vector(1)");
    const two = unwrap(vector(1, [4]), "vector(1) b");
    assert.equal(unwrap(dot(one, two), "dot 1-element"), 12);
    assert.equal(unwrap(dotParallel(one, two, pool), "dotParallel 1-element"), 12);
    const single = unwrap(matrix(1, 1, [5]), "matrix(1, 1)");
    assert.deepEqual(Array.from(unwrap(matVecParallel(single, one, pool), "matVecParallel 1x1").data), [15]);

    // More workers than rows: 2 rows over a pool of 4 works, same as single-thread.
    const m = unwrap(matrix(2, 3, [1, 2, 3, 4, 5, 6]), "matrix 2x3");
    const v = unwrap(vector(3, [1, 1, 1]), "vector 3");
    assert.deepEqual(Array.from(unwrap(matVec(m, v), "matVec 2x3").data), [6, 15]);
    assert.deepEqual(Array.from(unwrap(matVecParallel(m, v, pool), "matVecParallel 2x3").data), [6, 15]);

    // More workers than elements: a 3-element dot over a pool of 4.
    const three = unwrap(vector(3, [1, 2, 3]), "vector 3 a");
    const threeB = unwrap(vector(3, [4, 5, 6]), "vector 3 b");
    assert.equal(unwrap(dotParallel(three, threeB, pool), "dotParallel 3 over 4"), 32);
  } finally {
    pool.shutdown();
  }
});

test("parallel reduction: a bad argument is an invalid LockError Result, never a throw", () => {
  const pool = unwrap(Pool.new(2), "Pool.new(2)");
  try {
    const two = unwrap(vector(2, [1, 2]), "vector 2");
    const three = unwrap(vector(3, [1, 2, 3]), "vector 3");
    const m = unwrap(matrix(2, 3, [1, 2, 3, 4, 5, 6]), "matrix 2x3");

    const badDot = dot(two, three);
    assert.equal(badDot.tag, "err");
    if (badDot.tag === "err") {
      assert.equal(badDot.error.kind, "invalid");
      assert.equal(badDot.error.code, "ELOCK");
    }
    const badDotParallel = dotParallel(two, three, pool);
    assert.equal(badDotParallel.tag, "err");

    // A 2x3 matrix needs a 3-element vector; a 2-element one is invalid.
    const badMatVec = matVec(m, two);
    assert.equal(badMatVec.tag, "err");
    if (badMatVec.tag === "err") assert.equal(badMatVec.error.kind, "invalid");
    assert.equal(matVecParallel(m, two, pool).tag, "err");

    // A negative length is not a vector.
    assert.equal(vector(-1).tag, "err");
    // A data length that is not the vector's length is invalid.
    assert.equal(vector(2, [1, 2, 3]).tag, "err");
  } finally {
    pool.shutdown();
  }
});
