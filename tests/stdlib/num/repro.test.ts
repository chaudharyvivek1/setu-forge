/** WP-5.5.3 acceptance test — "repro: the same input produces the same token ids twice".
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-5.5.3.md` — scope "A test that runs the
 * model twice and compares", acceptance "Test passes". Branch 5.5 mission: "The same input
 * produces the same tokens whatever the thread count, so a benchmark number can be trusted and
 * a bug reproduced." `docs/setu-plan/06-verification/determinism.md` (VER-009): "The same input
 * produces byte-identical output." `docs/setu-plan/08-testing/T-049.md`: "A replayed run
 * reproduces the same tool outputs", "The test fails when the behaviour differs from the spec;
 * a failing case is kept as a regression case." `docs/setu-plan/00-overview/principles.md`
 * (5): "Deterministic by default. The same source and the same compiler version produce
 * byte-identical output. No timestamps, no map iteration order, no random names." This
 * package's brief (`ops/briefs/WP-5.5.3.md`): `tests/stdlib/num/repro.test.ts` — the whole
 * deliverable; no source file changes.
 *
 * What the "model" is
 * -------------------
 * There is no model runner in `src/` (the brief's open question). The fixture model is the one
 * the WP-5.5.1 acceptance test already uses: a fixed input vector `x` of `N` floats and `VOCAB`
 * fixed weight rows, one `dotParallel` per row for the logits, and `STEPS` tokens drawn from
 * the logits by the seeded sampling step (`sampleToken` over `Rand.fromSeed(seed)`, WP-5.5.2).
 * The fixed input, the fixed weights and the fixed seed are the "same input" the run replays.
 *
 * Sections:
 *   1. "repro: the same input produces the same token ids twice" — the acceptance test: two
 *      runs at 1 thread give the same token-id list, two runs at 4 threads give the same list,
 *      and the 1-thread and 4-thread lists are equal (the WP-5.5.1 guarantee); a perturbed run
 *      (a different seed) gives a different list, so the test can fail;
 *   2. "repro: the golden token-id list is kept as the regression case" — the list pinned to a
 *      checked-in golden value, so a change to the reduction order, the PRNG or the sampling
 *      step fails here instead of passing silently (T-049).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { dotParallel, vector, type Vector } from "../../../src/stdlib/num/reduce.js";
import { Pool } from "../../../src/stdlib/sync/pool.js";
import { Rand, sampleToken } from "../../../src/stdlib/rand/seed.js";

/** The fixed input length, vocabulary size, tokens per run and seed of the fixture model. */
const N = 256;
const VOCAB = 8;
const STEPS = 4;
const SEED = 42;

/** The fixed output scale of the model: the dot-product logits are multiplied by it. */
const LOGIT_SCALE = 0.05;

/** Unwrap an ok Result, failing the test with `what` on an err Result. */
function unwrap<T, E>(result: { tag: "ok"; value: T } | { tag: "err"; error: E }, what: string): T {
  if (result.tag !== "ok") assert.fail(`${what}: expected ok, got err ${JSON.stringify(result.error)}`);
  return result.value;
}

/** A fixed f64 fixture: `n` values from a deterministic sine/cosine mix (not exact in binary). */
function floats(n: number, phase: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.sin((i + 1) * phase) * 0.5 + Math.cos((i + 1) * phase * 0.5) * 0.25);
  return out;
}

/** The fixed input vector and the fixed weight rows of the fixture model. */
const INPUT: Vector = unwrap(vector(N, floats(N, 0.37)), "input vector");
const ROWS: readonly Vector[] = Array.from({ length: VOCAB }, (_, j) =>
  unwrap(vector(N, floats(N, 0.11 + 0.05 * j)), `weight row ${j}`),
);

/**
 * One run of the model path: one `dotParallel` per vocabulary row at `workers` workers for the
 * logits, then `STEPS` token ids drawn from those logits with the seeded sampling step.
 */
function runModel(input: Vector, rows: readonly Vector[], seed: number, workers: number): number[] {
  const pool = unwrap(Pool.new(workers), `Pool.new(${workers})`);
  try {
    const logits = rows.map(
      (row) => unwrap(dotParallel(row, input, pool), `dotParallel at ${workers} workers`) * LOGIT_SCALE,
    );
    const rand = Rand.fromSeed(seed);
    const tokens: number[] = [];
    for (let step = 0; step < STEPS; step++) tokens.push(sampleToken(logits, rand));
    return tokens;
  } finally {
    pool.shutdown();
  }
}

/** The token-id list the model produces for the fixed input at `SEED`, pinned by WP-5.5.3. */
const GOLDEN: readonly number[] = [1, 6, 0, 1];

test("repro: the same input produces the same token ids twice", () => {
  const first = runModel(INPUT, ROWS, SEED, 1);
  const second = runModel(INPUT, ROWS, SEED, 1);
  assert.equal(first.length, STEPS, "one token id per step");
  for (const id of first) assert.ok(Number.isInteger(id) && id >= 0 && id < VOCAB, `token id ${id} is in range`);
  assert.deepEqual(second, first, "two runs at 1 thread give the same token ids");

  const fourA = runModel(INPUT, ROWS, SEED, 4);
  const fourB = runModel(INPUT, ROWS, SEED, 4);
  assert.deepEqual(fourB, fourA, "two runs at 4 threads give the same token ids");
  assert.deepEqual(fourA, first, "the token ids are the same at 1 and 4 threads (WP-5.5.1)");

  // The test can fail: a different seed is a different input and draws a different list.
  const perturbed = runModel(INPUT, ROWS, SEED + 1, 1);
  assert.notDeepEqual(perturbed, first, "a different seed gives a different token-id list");
});

test("repro: the golden token-id list is kept as the regression case", () => {
  const got = runModel(INPUT, ROWS, SEED, 1);
  assert.deepEqual(got, [...GOLDEN], "the fixed input, weights and seed reproduce the golden token ids");
  assert.deepEqual(runModel(INPUT, ROWS, SEED, 4), [...GOLDEN], "and the golden list at 4 threads too");
});
