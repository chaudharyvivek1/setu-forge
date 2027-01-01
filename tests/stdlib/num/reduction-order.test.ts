/** WP-5.5.1 acceptance test — the fixed reduction order of std.num ("Fixed reduction order").
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-5.5.1.md` — scope "Reduce in a fixed order
 * regardless of workers", acceptance "Token ids match at 1 and 4 threads". Branch 5.5 mission:
 * "The same input produces the same tokens whatever the thread count, so a benchmark number can
 * be trusted and a bug reproduced." `docs/setu-plan/06-verification/determinism.md` (VER-009):
 * "The same input produces byte-identical output." `docs/setu-plan/00-overview/principles.md`
 * (5): "Deterministic by default. The same source and the same compiler version produce
 * byte-identical output. No timestamps, no map iteration order, no random names."
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "par for runs the
 * iterations in parallel and waits for all of them to finish." This package's brief
 * (`ops/briefs/WP-5.5.1.md`): `src/stdlib/num/reduce.ts` — the fixed-order reduction, with the
 * parallel path beside it.
 *
 * What this test is
 * -----------------
 * The fixed order: the elements of a dot product are cut into fixed blocks of `REDUCTION_BLOCK`
 * (64) elements, each block is summed in increasing index order, and the block sums are combined
 * by a pairwise binary tree in index order (`combineFixed`). That order depends only on the
 * length of the input — never on the worker count, never on which worker finishes first — so
 * `dotParallel(a, b, pool)` returns the same bits at 1, 2 and 4 workers, and the same bits as
 * the single-threaded fixed-order reference `dotFixed(a, b)`.
 *
 * Sections:
 *   1. "fixed reduction order: token ids match at 1 and 4 threads" — the acceptance test: the
 *      logits of a small model (one dot product per vocabulary row) and the token id the seeded
 *      sampling step draws from them are the same at 1, 2 and 4 threads;
 *   2. "fixed reduction order: a 1000-term float sum is identical at every worker count" — the
 *      result at every worker count equals the fixed-order reference computed in the test;
 *   3. "fixed reduction order: a known-order reference fixes what the fixed order is" — small
 *      inputs where the pairwise tree and a left fold differ;
 *   4. "fixed reduction order: the API — dotFixed, combineFixed, fixedBlocks" — the exported
 *      fixed-order pieces, and the edges (empty, one element, more workers than blocks).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  combineFixed,
  dotBlock,
  dotFixed,
  dotParallel,
  fixedBlocks,
  REDUCTION_BLOCK,
  vector,
  type Vector,
} from "../../../src/stdlib/num/reduce.js";
import { Pool } from "../../../src/stdlib/sync/pool.js";
import { Rand, sampleToken } from "../../../src/stdlib/rand/seed.js";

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

/** `dotParallel(a, b, pool)` at `workers` workers, the pool shut down afterwards. */
function dotAt(a: Vector, b: Vector, workers: number): number {
  const pool = unwrap(Pool.new(workers), `Pool.new(${workers})`);
  try {
    return unwrap(dotParallel(a, b, pool), `dotParallel at ${workers} workers`);
  } finally {
    pool.shutdown();
  }
}

/**
 * The fixed order, written out independently of the module: blocks of 64 elements summed in
 * increasing index order, the block sums combined by a pairwise binary tree in index order (an
 * odd last sum carried up unchanged).
 */
function fixedOrder(a: readonly number[], b: readonly number[]): number {
  const partials: number[] = [];
  for (let start = 0; start < a.length; start += 64) {
    const end = Math.min(a.length, start + 64);
    let sum = 0;
    for (let i = start; i < end; i++) sum += a[i]! * b[i]!;
    partials.push(sum);
  }
  let level = partials;
  while (level.length > 1) {
    const next: number[] = [];
    for (let i = 0; i + 1 < level.length; i += 2) next.push(level[i]! + level[i + 1]!);
    if (level.length % 2 === 1) next.push(level[level.length - 1]!);
    level = next;
  }
  return level[0] ?? 0;
}

test("fixed reduction order: token ids match at 1 and 4 threads", () => {
  const n = 1000;
  const vocab = 8;
  const x = unwrap(vector(n, floats(n, 0.37)), "vector x");
  const rows: Vector[] = [];
  for (let j = 0; j < vocab; j++) rows.push(unwrap(vector(n, floats(n, 0.11 + 0.05 * j)), `row ${j}`));

  // The logits of the model: one dot product per vocabulary row, then the seeded sampling step.
  const logitsAt = (workers: number): number[] => rows.map((row) => dotAt(row, x, workers));
  const tokensAt = (workers: number): number => sampleToken(logitsAt(workers), Rand.fromSeed(42));

  const logits1 = logitsAt(1);
  const logits4 = logitsAt(4);
  assert.deepEqual(logits4, logits1, "the logits are the same bits at 1 and 4 threads");
  for (let j = 0; j < vocab; j++) assert.ok(Object.is(logits4[j], logits1[j]), `logit ${j} is bit-identical`);
  assert.deepEqual(logitsAt(2), logits1, "the logits are the same bits at 1 and 2 threads");

  const token1 = tokensAt(1);
  const token4 = tokensAt(4);
  assert.ok(Number.isInteger(token1) && token1 >= 0 && token1 < vocab, `token id ${token1} is in range`);
  assert.equal(token4, token1, "the sampled token id is the same at 1 and 4 threads");
  assert.equal(tokensAt(2), token1, "the sampled token id is the same at 1 and 2 threads");
});

test("fixed reduction order: a 1000-term float sum is identical at every worker count", () => {
  const n = 1000;
  const aData = floats(n, 0.37);
  const bData = floats(n, 0.13);
  const a = unwrap(vector(n, aData), "vector a");
  const b = unwrap(vector(n, bData), "vector b");

  const expected = fixedOrder(aData, bData);
  for (const workers of [1, 2, 4]) {
    const got = dotAt(a, b, workers);
    assert.ok(Object.is(got, expected), `dotParallel at ${workers} workers is the fixed-order sum (got ${got}, expected ${expected})`);
  }
  // The fixed order is not the left fold of the whole vector: that is what makes it a tree.
  let leftFold = 0;
  for (let i = 0; i < n; i++) leftFold += aData[i]! * bData[i]!;
  assert.ok(!Object.is(leftFold, expected), "the 1000-term fixture tells the tree apart from a left fold");
});

test("fixed reduction order: a known-order reference fixes what the fixed order is", () => {
  // [1, 2, 3, 4]: the pairwise tree is (1+2) + (3+4) = 10.
  const small = unwrap(vector(4, [1, 2, 3, 4]), "vector small");
  assert.equal(dotAt(small, small, 1), 30, "1*1 + 2*2 + 3*3 + 4*4 = 30");
  assert.equal(fixedOrder([1, 2, 3, 4], [1, 2, 3, 4]), 30);

  // Four blocks of 64: block 0 sums to 1e16, block 1 to 1, block 2 to -1e16, block 3 to 1.
  // The tree is (1e16 + 1) + (-1e16 + 1) = 0, while a left fold over the whole vector is
  // ((1e16 + 1) + -1e16) + 1 = 1. The result is the tree, at every worker count.
  const cancelData = new Array<number>(256).fill(0);
  cancelData[0] = 1e16;
  cancelData[64] = 1;
  cancelData[128] = -1e16;
  cancelData[192] = 1;
  const onesData = new Array<number>(256).fill(1);
  const cancel = unwrap(vector(256, cancelData), "vector cancel");
  const ones = unwrap(vector(256, onesData), "vector ones");
  assert.equal(fixedOrder(cancelData, onesData), 0, "the fixed order is the tree, 0");
  let leftFold = 0;
  for (let i = 0; i < 256; i++) leftFold += cancelData[i]! * onesData[i]!;
  assert.equal(leftFold, 1, "a left fold over the same terms is 1");
  for (const workers of [1, 2, 4]) {
    assert.ok(Object.is(dotAt(cancel, ones, workers), 0), `the tree gives 0 at ${workers} workers, not the left fold's 1`);
  }
});

test("fixed reduction order: the API — dotFixed, combineFixed, fixedBlocks", () => {
  const n = 1000;
  const aData = floats(n, 0.37);
  const bData = floats(n, 0.13);
  const a = unwrap(vector(n, aData), "vector a");
  const b = unwrap(vector(n, bData), "vector b");

  // The single-threaded fixed-order reference and the parallel path agree bit for bit.
  const reference = unwrap(dotFixed(a, b), "dotFixed");
  assert.ok(Object.is(reference, fixedOrder(aData, bData)), "dotFixed is the fixed-order sum");
  for (const workers of [1, 2, 4]) {
    assert.ok(Object.is(dotAt(a, b, workers), reference), `dotParallel at ${workers} workers equals dotFixed`);
  }

  // combineFixed: a pairwise binary tree over the partials in index order.
  assert.equal(combineFixed([]), 0, "no partials, 0");
  assert.equal(combineFixed([7]), 7, "one partial is itself");
  assert.equal(combineFixed([1, 2, 3, 4]), 10, "(1+2) + (3+4)");
  assert.equal(combineFixed([1, 1e16, -1e16, 1]), 0, "the tree, not the left fold (which is 1)");
  assert.equal(combineFixed([1, 2, 3]), 6, "an odd last partial is carried up");

  // fixedBlocks: fixed blocks of REDUCTION_BLOCK elements, the last one short.
  assert.equal(REDUCTION_BLOCK, 64);
  assert.deepEqual(
    fixedBlocks(130).map((block) => [block.start, block.end]),
    [
      [0, 64],
      [64, 128],
      [128, 130],
    ],
  );
  assert.deepEqual(fixedBlocks(0), [], "no elements, no blocks");
  assert.deepEqual(fixedBlocks(64).map((block) => [block.start, block.end]), [[0, 64]]);

  // The block sums of dotBlock, combined by combineFixed, are dotFixed.
  const partials = fixedBlocks(n).map((block) => dotBlock({ a: a.data, b: b.data, start: block.start, end: block.end }));
  assert.ok(Object.is(combineFixed(partials), reference), "the fixed blocks, combined, are dotFixed");

  // The edges: an empty vector is 0, one element is its product, more workers than blocks works.
  const empty = unwrap(vector(0), "vector empty");
  assert.equal(unwrap(dotFixed(empty, empty), "dotFixed empty"), 0);
  assert.equal(dotAt(empty, empty, 4), 0);
  const one = unwrap(vector(1, [3]), "vector one");
  const two = unwrap(vector(1, [5]), "vector two");
  assert.equal(unwrap(dotFixed(one, two), "dotFixed one element"), 15);
  assert.equal(dotAt(one, two, 4), 15, "more workers than blocks still gives 15");
  const four = unwrap(vector(4, [1, 2, 3, 4]), "vector four");
  assert.equal(dotAt(four, four, 4), 30, "four blocks and four workers");
});
