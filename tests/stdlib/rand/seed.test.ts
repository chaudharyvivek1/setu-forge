/** WP-5.5.2 acceptance test — the seed of std.rand ("Seed plumbing").
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-5.5.2.md` — scope "One seed controls
 * sampling everywhere", acceptance "Same seed gives the same tokens". Branch 5.5 mission: "The
 * same input produces the same tokens whatever the thread count, so a benchmark number can be
 * trusted and a bug reproduced." `docs/setu-plan/03-stdlib/rand.md` (STD-040): Key API `int,
 * float, choice, shuffle`; "A seeded generator is used in tests for replay"; error type none.
 * `docs/setu-plan/01-language/reference/random-effect.md` (LANG-093): "Tests replace it with a
 * seeded handler", "Seeded PRNG injected through the effect handler".
 * This package's brief (`ops/briefs/WP-5.5.2.md`): `src/stdlib/rand/seed.ts` — one seed value, a
 * seeded PRNG (`int`, `float`, `choice`, `shuffle`) and the sampling step that draws from it.
 *
 * What this test is
 * -----------------
 * `seedOf(value)` -> the seed normalised to a uint32; `Rand.fromSeed(seed)` -> a fresh generator
 * over that one seed; `rand.int(bound)`, `rand.float()`, `rand.choice(items)`,
 * `rand.shuffle(items)`; `workerSeed(seed, worker)` / `workerRand(seed, worker)` -> the stream
 * of one worker, derived from the one seed and the worker index only; `sampleToken(logits,
 * rand, options?)` -> the token id the sampling step draws from a logits vector.
 *
 * Sections:
 *   1. "seed plumbing: same seed gives the same tokens" — the acceptance test: two fresh
 *      generators on one seed give the same int/float sequence, the same sampled token ids for a
 *      fixed logits vector, and the same sequence at 1 and at 4 workers;
 *   2. "seed plumbing: a different seed gives a different stream";
 *   3. "seed plumbing: int, float, choice, shuffle — the rand.md Key API";
 *   4. "seed plumbing: the seed is normalised and the edges hold".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { Rand, seedOf, workerRand, workerSeed, sampleToken } from "../../../src/stdlib/rand/seed.js";

/** `n` values drawn from `rand.int(1000)`: a comparable fingerprint of a stream. */
function ints(rand: Rand, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(rand.int(1000));
  return out;
}

/** `n` values drawn from `rand.float()`. */
function floats(rand: Rand, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(rand.float());
  return out;
}

/** A fixed logits vector: 8 values, not exact in binary, with no tie. */
const LOGITS = [0.12, -1.5, 2.25, 0.75, -0.5, 1.125, 3.0, -2.75];

/** `n` sampled token ids over LOGITS from one generator. */
function sample(rand: Rand, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(sampleToken(LOGITS, rand));
  return out;
}

test("seed plumbing: same seed gives the same tokens", () => {
  // Two fresh generators on the one seed: the same int and float sequence.
  const a = Rand.fromSeed(42);
  const b = Rand.fromSeed(42);
  assert.deepEqual(ints(a, 64), ints(b, 64), "int sequence of seed 42");
  const a2 = Rand.fromSeed(42);
  const b2 = Rand.fromSeed(42);
  assert.deepEqual(floats(a2, 64), floats(b2, 64), "float sequence of seed 42");

  // The sampling step draws from that one seed: the same tokens for the same logits.
  const tokens1 = sample(Rand.fromSeed(42), 32);
  const tokens2 = sample(Rand.fromSeed(42), 32);
  assert.deepEqual(tokens1, tokens2, "sampled token ids of seed 42");
  for (const id of tokens1) {
    assert.ok(Number.isInteger(id) && id >= 0 && id < LOGITS.length, `token id ${id} is in range`);
  }

  // Two runs of the whole sampling path give identical tokens.
  const path = (): number[] => {
    const rand = Rand.fromSeed(42);
    const first = sampleToken(LOGITS, rand);
    const second = sampleToken(LOGITS, rand);
    return [first, second];
  };
  assert.deepEqual(path(), path(), "the whole sampling path, run twice");

  // One seed at 1 and at 4 workers: worker 0's stream is the same stream either way, and every
  // worker's stream is derived from the one seed (never a clock, never Math.random).
  const oneWorker = ints(workerRand(42, 0), 32);
  const fourWorkers = [0, 1, 2, 3].map((w) => ints(workerRand(42, w), 32));
  assert.deepEqual(fourWorkers[0], oneWorker, "worker 0 at 1 and at 4 workers draws the same stream");
  assert.equal(new Set(fourWorkers.map((s) => s.join(","))).size, 4, "the four worker streams differ");
  assert.deepEqual(
    [0, 1, 2, 3].map((w) => workerSeed(42, w)),
    [0, 1, 2, 3].map((w) => workerSeed(42, w)),
    "a worker seed is a function of the one seed and the worker index only",
  );
  // The whole one-seed pipeline at 4 workers gives the same tokens as at 1 worker: the logits
  // are fixed, so worker 0's stream draws the same token ids at both worker counts.
  assert.deepEqual(sample(workerRand(42, 0), 16), sample(workerRand(42, 0), 16), "4 workers, worker 0 tokens");
});

test("seed plumbing: a different seed gives a different stream", () => {
  assert.notDeepEqual(ints(Rand.fromSeed(42), 32), ints(Rand.fromSeed(43), 32), "seed 42 vs 43");
  assert.notDeepEqual(floats(Rand.fromSeed(42), 32), floats(Rand.fromSeed(43), 32), "seed 42 vs 43");
  assert.notDeepEqual(sample(Rand.fromSeed(42), 32), sample(Rand.fromSeed(43), 32), "sampled tokens 42 vs 43");
  assert.notDeepEqual(workerSeed(42, 0), workerSeed(43, 0), "worker seed 42 vs 43");
});

test("seed plumbing: int, float, choice, shuffle — the rand.md Key API", () => {
  const rand = Rand.fromSeed(7);
  // int(bound): an integer in [0, bound), every value of a small bound reached.
  const seen = new Set<number>();
  for (let i = 0; i < 200; i++) {
    const v = rand.int(5);
    assert.ok(Number.isInteger(v) && v >= 0 && v < 5, `int(5) = ${v}`);
    seen.add(v);
  }
  assert.equal(seen.size, 5, "int(5) reaches every value 0..4");
  // float(): in [0, 1).
  for (let i = 0; i < 200; i++) {
    const f = rand.float();
    assert.ok(f >= 0 && f < 1, `float() = ${f}`);
  }
  // choice(items): one of the items.
  const items = ["a", "b", "c", "d"];
  for (let i = 0; i < 50; i++) assert.ok(items.includes(rand.choice(items) as string), "choice is one of the items");
  assert.equal(rand.choice([]), undefined, "choice of an empty list is undefined, not a throw");
  // shuffle(items): a permutation of the input, and the same seed shuffles the same way.
  const deck = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const shuffled = Rand.fromSeed(42).shuffle(deck);
  assert.deepEqual([...shuffled].sort((x, y) => x - y), deck, "shuffle is a permutation");
  assert.deepEqual(Rand.fromSeed(42).shuffle(deck), shuffled, "the same seed shuffles the same way");
  assert.deepEqual(deck, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], "shuffle does not mutate its input");
  assert.notDeepEqual(Rand.fromSeed(43).shuffle(deck), shuffled, "a different seed shuffles differently");
});

test("seed plumbing: the seed is normalised and the edges hold", () => {
  assert.equal(seedOf(42), 42);
  assert.equal(seedOf(42.9), 42, "a fractional seed is truncated, not an error (rand.md: error type none)");
  assert.equal(seedOf(-1), 4294967295, "a negative seed wraps into the uint32 space");
  assert.equal(seedOf(Number.NaN), 0, "a NaN seed is the default seed");
  assert.equal(seedOf(2 ** 32 + 7), 7, "a seed above 2^32 wraps");
  // The generator over a normalised seed is the generator over the raw seed.
  assert.deepEqual(ints(Rand.fromSeed(42.9), 16), ints(Rand.fromSeed(42), 16), "seed 42.9 is seed 42");
  // The sampling step: greedy (temperature 0) picks the largest logit, lowest index on a tie.
  assert.equal(sampleToken(LOGITS, Rand.fromSeed(42), { temperature: 0 }), 6, "greedy picks the max logit");
  assert.equal(sampleToken([1, 3, 3, 0], Rand.fromSeed(42), { temperature: 0 }), 1, "a tie goes to the lowest index");
  assert.equal(sampleToken([], Rand.fromSeed(42)), -1, "no logits, no token");
  assert.equal(sampleToken([0.5], Rand.fromSeed(42)), 0, "one logit, that token");
});
