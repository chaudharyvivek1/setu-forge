/** Setu compiler — a seeded pseudo-random number generator for the differential fuzzer (WP-100).
 *
 * The fuzzer must be reproducible: the same seed has to give the same program, on every machine
 * and every run. `Math.random` gives none of that, so the fuzzer carries its own generator here
 * and never calls `Math.random`.
 *
 * The generator is mulberry32 — a 32-bit state, an integer mix, one float per call. It is small,
 * has no dependency, and its output is fully determined by the seed: the same seed gives the same
 * stream on any platform, because every step is 32-bit integer arithmetic (`>>> 0` and
 * `Math.imul`), never a floating-point operation whose rounding could differ.
 *
 * Two kinds of seed:
 *
 *   - a *run seed* — the `--seed` of one fuzzing run, and the seed a report records;
 *   - a *program seed* — one per generated program, derived from the run seed and the program's
 *     index with `deriveSeed`, so program `i` of a run is always the same program, and a
 *     divergence can be replayed from the single number the report prints.
 *
 * Plan: WP-100 (differential fuzzer), T-038, T-039.
 */

/** A seeded pseudo-random stream. Every method is a pure function of the stream's state. */
export interface Prng {
  /** The seed the stream was created with. */
  readonly seed: number;
  /** The next value, uniformly in `[0, 1)`. */
  next(): number;
  /** The next integer, uniformly in `[0, maxExclusive)`. `maxExclusive` must be at least 1. */
  int(maxExclusive: number): number;
  /** True with the given probability (`0.5` by default). */
  bool(probability?: number): boolean;
  /** One item of a non-empty list, chosen uniformly. */
  pick<T>(items: readonly T[]): T;
}

/** Mulberry32: the next float in `[0, 1)` and the new state, from the old state. */
function mulberry32Step(state: number): readonly [number, number] {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let mixed = nextState;
  mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)) ^ mixed;
  const value = ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  return [value, nextState];
}

/** A fresh pseudo-random stream for one seed. The same seed always gives the same stream. */
export function makePrng(seed: number): Prng {
  let state = seed >>> 0;
  const stream: Prng = {
    seed: seed >>> 0,
    next(): number {
      const [value, nextState] = mulberry32Step(state);
      state = nextState;
      return value;
    },
    int(maxExclusive: number): number {
      if (!Number.isInteger(maxExclusive) || maxExclusive < 1) {
        throw new RangeError(`int(maxExclusive) needs an integer >= 1, got ${String(maxExclusive)}`);
      }
      // `next()` is in [0, 1), so the floor is in [0, maxExclusive - 1].
      return Math.floor(stream.next() * maxExclusive);
    },
    bool(probability = 0.5): boolean {
      return stream.next() < probability;
    },
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) throw new RangeError("pick needs a non-empty list");
      const index = stream.int(items.length);
      const item = items[index];
      if (item === undefined) throw new RangeError(`pick index ${index} out of range`);
      return item;
    },
  };
  return stream;
}

/** The seed of program `index` in a run that was started with `seed`.
 *
 * Derived with an integer mix so that neighbouring indices give unrelated streams and the pair
 * `(seed, index)` always gives the same program seed — that is what lets a report name one
 * number per divergence and have it reproduce the program. */
export function deriveSeed(seed: number, index: number): number {
  let hash = (seed >>> 0) ^ Math.imul((index + 1) >>> 0, 0x9e3779b1);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** The program seeds of a run: `count` seeds, in index order. */
export function programSeeds(seed: number, count: number): number[] {
  const seeds: number[] = [];
  for (let index = 0; index < count; index++) seeds.push(deriveSeed(seed, index));
  return seeds;
}
