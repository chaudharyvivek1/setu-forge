/** WP-5.3.2 acceptance test — chunk sizing (std.num).
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. Branch mission
 * (seed): "Split the output rows of matmul across the pool, with the same numeric result as
 * the single-threaded kernel." This package's scope line: "Pick a chunk so each worker gets at
 * least one block." Its acceptance line: "No worker starves on a 512-row matmul."
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "par for runs the
 * iterations in parallel and waits for all of them to finish"; the body may only write to
 * distinct indices (E6021) — a chunk owns whole rows. `docs/setu-plan/03-stdlib/sync.md`:
 * error type LockError, "Every function that can fail returns Result, never a panic."
 * Work package: WP-5.3.2.
 *
 * What this test is
 * -----------------
 * `chunkSize(rows, workers)` -> the rows per chunk; `chunkRows(rows, workers)` -> the chunk
 * row bands `{ start, end }`, a near-even split of `rows` over `min(workers, rows)` workers.
 *
 * Sections of the test:
 *   1. "chunk sizing: no worker starves on a 512-row matmul" — the acceptance test: 512 rows
 *      over 4 workers and over 8 workers gives every worker at least one row, the per-worker
 *      row counts differ by at most one, and the bands cover 0..rows with no gap or overlap;
 *   2. "chunk sizing: fewer rows than workers" — 3 rows over 8 workers is 3 chunks of 1, never
 *      an empty chunk and never a crash;
 *   3. "chunk sizing: 0 rows yields no chunks" and "a computed chunk is never 0";
 *   4. "chunk sizing: a bad argument is an invalid LockError Result, never a throw" — zero
 *      workers, a negative or fractional row count.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { chunkRows, chunkSize } from "../../../src/stdlib/num/chunk.js";

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

test("chunk sizing: no worker starves on a 512-row matmul", () => {
  for (const workers of [4, 8]) {
    const chunks = unwrap(chunkRows(512, workers), `chunkRows(512, ${workers})`);
    const size = unwrap(chunkSize(512, workers), `chunkSize(512, ${workers})`);
    assert.equal(chunks.length, workers, `${workers} workers each get a chunk`);
    assert.equal(size, 512 / workers, "the chunk size of an even split");

    // Every worker gets at least one row, and the counts differ by at most one.
    const counts = chunks.map((c) => c.end - c.start);
    assert.ok(counts.every((n) => n >= 1), `no worker starves: ${counts.join(",")}`);
    assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, `counts differ by at most one: ${counts.join(",")}`);

    // The bands cover 0..512 in order, with no gap and no overlap.
    let next = 0;
    for (const c of chunks) {
      assert.equal(c.start, next, "bands are contiguous");
      assert.ok(c.end > c.start, "a chunk is never empty");
      next = c.end;
    }
    assert.equal(next, 512, "the bands cover every row");
  }
});

test("chunk sizing: fewer rows than workers is one row per chunk, never empty", () => {
  const chunks = unwrap(chunkRows(3, 8), "chunkRows(3, 8)");
  assert.equal(chunks.length, 3, "one chunk per row, no more chunks than rows");
  assert.deepEqual(
    chunks.map((c) => c.end - c.start),
    [1, 1, 1],
    "3 chunks of 1",
  );
  assert.deepEqual(
    chunks.map((c) => c.start),
    [0, 1, 2],
    "the three rows in order",
  );
  assert.equal(unwrap(chunkSize(3, 8), "chunkSize(3, 8)"), 1, "a chunk of one row");
});

test("chunk sizing: 0 rows yields no chunks and a computed chunk is never 0", () => {
  assert.deepEqual(unwrap(chunkRows(0, 4), "chunkRows(0, 4)"), [], "0 rows is no chunks");
  assert.equal(unwrap(chunkSize(0, 4), "chunkSize(0, 4)"), 0, "no rows needs no chunk");

  for (let rows = 1; rows <= 40; rows++) {
    for (const workers of [1, 2, 3, 4, 5, 8, 16, 64]) {
      const size = unwrap(chunkSize(rows, workers), `chunkSize(${rows}, ${workers})`);
      assert.ok(size >= 1, `chunkSize(${rows}, ${workers}) is never 0`);
      const chunks = unwrap(chunkRows(rows, workers), `chunkRows(${rows}, ${workers})`);
      assert.equal(chunks.length, Math.min(workers, rows), "never more chunks than rows");
      assert.ok(
        chunks.every((c) => c.end > c.start),
        `no empty chunk at ${rows} rows, ${workers} workers`,
      );
      assert.equal(chunks[chunks.length - 1]!.end, rows, "the last chunk ends at the last row");
    }
  }
});

test("chunk sizing: a bad argument is an invalid LockError Result, never a throw", () => {
  for (const [rows, workers] of [
    [512, 0],
    [-1, 4],
    [10, -2],
    [1.5, 4],
    [512, 2.5],
    [Number.NaN, 4],
  ] as [number, number][]) {
    for (const result of [chunkSize(rows, workers), chunkRows(rows, workers)]) {
      assert.equal(result.tag, "err", `rows=${rows} workers=${workers} is an err Result`);
      if (result.tag === "err") {
        assert.equal(result.error.kind, "invalid", "the LockError kind is invalid");
        assert.equal(result.error.code, "ELOCK", "the LockError code is ELOCK");
        assert.equal(typeof result.error.message, "string", "the LockError carries a message");
      }
    }
  }
});
