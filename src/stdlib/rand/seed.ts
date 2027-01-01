/** Setu Forge — the one seed of std.rand (WP-5.5.2, "Seed plumbing").
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-5.5.2.md` — scope "One seed controls
 * sampling everywhere", acceptance "Same seed gives the same tokens". Branch 5.5 mission: "The
 * same input produces the same tokens whatever the thread count, so a benchmark number can be
 * trusted and a bug reproduced." `docs/setu-plan/03-stdlib/rand.md` (STD-040): purpose "Random
 * numbers behind the random effect", Key API `int, float, choice, shuffle`, effects `random`,
 * error type `none`, "A seeded generator is used in tests for replay". `docs/setu-plan/01-language/
 * reference/random-effect.md` (LANG-093): "Tests replace it with a seeded handler", "Seeded PRNG
 * injected through the effect handler", "A pure function may not call random; determinism is part
 * of the purity contract." This package's brief (`ops/briefs/WP-5.5.2.md`): `src/stdlib/rand/seed.ts`
 * — one seed value, a seeded PRNG (the rand.md Key API) and the sampling step that draws from it.
 *
 * What this module is
 * -------------------
 *   seedOf(value)              -> Seed          the seed normalised to a uint32
 *   Rand.fromSeed(seed)        -> Rand          a fresh generator over that one seed
 *   rand.int(bound)            -> number        a uniform integer in [0, bound)
 *   rand.float()               -> number        a uniform float in [0, 1)
 *   rand.choice(items)         -> T | undefined one item, uniform
 *   rand.shuffle(items)        -> T[]           a shuffled copy (Fisher-Yates)
 *   workerSeed(seed, worker)   -> Seed          the seed of one worker's stream
 *   workerRand(seed, worker)   -> Rand          the generator of one worker's stream
 *   sampleToken(logits, rand, options?) -> number   the sampling step: one token id
 *
 * The one seed
 * ------------
 * Every value here comes from one uint32 seed and nothing else. There is no clock, no
 * `Math.random`, no per-call entropy: the same seed gives the same stream on every machine and
 * on every run, which is what "same seed gives the same tokens" and "a seeded generator is used
 * in tests for replay" ask for. A worker's stream is derived from the one seed and the worker
 * index (`workerSeed(seed, worker)`) — never from the worker count and never from the platform —
 * so worker 0 draws the same stream at 1 worker and at 4 workers.
 *
 * The PRNG
 * --------
 * The plan names no algorithm (the brief's open question), so this module fixes one:
 * xoshiro128** (Blackman and Vigna) over four uint32 state words, seeded from the one seed by
 * splitmix32 (Steele et al.). Both are 32-bit integer arithmetic only — `Math.imul`, `>>>`, `<<`
 * and `|` — so the stream is the same on every JavaScript engine and every backend that emits
 * the same operations. A seed is normalised with `seedOf`: a fractional seed is truncated and a
 * seed outside 0..2^32-1 wraps, because std.rand's error type is none (rand.md, At a glance) —
 * there is no seed error to return.
 *
 * The sampling step
 * -----------------
 * `sampleToken(logits, rand, options?)` draws one token id from a logits vector with the
 * generator's stream: softmax over the logits at `temperature` (default 1) and one `float()`
 * draw against the cumulative weights. `temperature: 0` is greedy — the largest logit, the
 * lowest index on a tie — and consumes no draw. An empty logits vector has no token: -1. The
 * logits come from the reduction of `src/stdlib/num/reduce.ts`, whose fixed order (WP-5.5.1)
 * makes them the same bits at every worker count, so the same seed and the same logits give the
 * same token at 1 and at 4 threads.
 *
 * Out of scope here (their own packages): the fixed reduction order (WP-5.5.1), the repro test
 * (WP-5.5.3), the guarantee page (WP-5.5.4), the random effect checker (LANG-093), the matmul
 * and reduction kernels (WP-5.3.x), the pool and the thread-count flag (WP-5.2.x), the rest of
 * std.rand beyond the seeded path.
 */

/** A seed: one uint32, the single value every draw in this module comes from. */
export type Seed = number;

/** The seed a caller gets when it does not pass one: 0. */
export const DEFAULT_SEED: Seed = 0;

/** The mask of a uint32. */
const UINT32 = 0x1_0000_0000;

/**
 * Normalise a seed to the uint32 space: a fraction is truncated toward zero, a value outside
 * 0..2^32-1 wraps modulo 2^32, and a value that is not a finite number is the default seed.
 * std.rand's error type is none (rand.md), so a seed is never an error.
 */
export function seedOf(value: number): Seed {
  if (!Number.isFinite(value)) return DEFAULT_SEED;
  return Math.trunc(value) >>> 0;
}

/** Rotate a uint32 left by `k` bits. */
function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/** One step of splitmix32: the next 32-bit word and the advanced state. */
function splitmix32(state: number): { word: number; state: number } {
  const s = (state + 0x9e3779b9) >>> 0;
  let z = s;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0;
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
  z = (z ^ (z >>> 15)) >>> 0;
  return { word: z, state: s };
}

/**
 * A seeded generator: xoshiro128** over four uint32 state words, the state seeded from the one
 * seed by splitmix32. Every method draws from the stream in order, so a fresh generator over the
 * same seed replays the same sequence.
 */
export class Rand {
  /** The seed this generator was built from, normalised to a uint32. */
  readonly seed: Seed;

  #s0: number;
  #s1: number;
  #s2: number;
  #s3: number;

  constructor(seed: number = DEFAULT_SEED) {
    this.seed = seedOf(seed);
    let state = this.seed;
    let step = splitmix32(state);
    this.#s0 = step.word;
    state = step.state;
    step = splitmix32(state);
    this.#s1 = step.word;
    state = step.state;
    step = splitmix32(state);
    this.#s2 = step.word;
    state = step.state;
    step = splitmix32(state);
    this.#s3 = step.word;
    // xoshiro needs a non-zero state; splitmix32 from a seed never produces four zero words,
    // but keep the guard so a zero state can never stick the generator at 0.
    if ((this.#s0 | this.#s1 | this.#s2 | this.#s3) === 0) this.#s0 = 1;
  }

  /** A fresh generator over `seed` (default `DEFAULT_SEED`). Same as `new Rand(seed)`. */
  static fromSeed(seed: number = DEFAULT_SEED): Rand {
    return new Rand(seed);
  }

  /** The next 32-bit unsigned word of the stream (one xoshiro128** step). */
  nextUint32(): number {
    const result = Math.imul(rotl(Math.imul(this.#s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.#s1 << 9) >>> 0;
    this.#s2 = (this.#s2 ^ this.#s0) >>> 0;
    this.#s3 = (this.#s3 ^ this.#s1) >>> 0;
    this.#s1 = (this.#s1 ^ this.#s2) >>> 0;
    this.#s0 = (this.#s0 ^ this.#s3) >>> 0;
    this.#s2 = (this.#s2 ^ t) >>> 0;
    this.#s3 = rotl(this.#s3, 11);
    return result;
  }

  /** A uniform float in [0, 1): one 32-bit word over 2^32 (rand.md Key API: float). */
  float(): number {
    return this.nextUint32() / UINT32;
  }

  /**
   * A uniform integer in [0, bound) (rand.md Key API: int). Rejection sampling, so every value
   * of the range is equally likely. A `bound` that is not at least 2 is 0, never an error
   * (rand.md: error type none); a bound above 2^32 uses a float draw.
   */
  int(bound: number): number {
    const n = Math.trunc(bound);
    if (!(n >= 2)) return 0;
    if (n > UINT32) return Math.floor(this.float() * n);
    const limit = UINT32 - (UINT32 % n);
    for (;;) {
      const x = this.nextUint32();
      if (x < limit) return x % n;
    }
  }

  /** One item of `items`, uniform (rand.md Key API: choice); undefined for an empty list. */
  choice<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) return undefined;
    return items[this.int(items.length)];
  }

  /** A shuffled copy of `items` (rand.md Key API: shuffle) — Fisher-Yates from the end. */
  shuffle<T>(items: readonly T[]): T[] {
    const out = items.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const swap = out[i]!;
      out[i] = out[j]!;
      out[j] = swap;
    }
    return out;
  }
}

/**
 * The seed of worker `worker`'s stream, derived from the one seed and the worker index only —
 * not from the worker count, not from a clock. Worker 0 has the same seed at 1 worker and at 4.
 */
export function workerSeed(seed: number, worker: number): Seed {
  const mixed = (seedOf(seed) ^ Math.imul(seedOf(worker) + 1, 0x9e3779b1)) >>> 0;
  return splitmix32(mixed).word >>> 0;
}

/** The generator of worker `worker`'s stream: `new Rand(workerSeed(seed, worker))`. */
export function workerRand(seed: number, worker: number): Rand {
  return new Rand(workerSeed(seed, worker));
}

/** Options of the sampling step. */
export interface SampleOptions {
  /** Softmax temperature; the default 1. 0 (or less) is greedy: the largest logit. */
  readonly temperature?: number;
}

/**
 * The sampling step: draw one token id from a logits vector with `rand`'s stream. Softmax over
 * the logits at `temperature` (default 1), then one `float()` draw against the cumulative
 * weights. `temperature: 0` is greedy — the largest logit, the lowest index on a tie — and
 * consumes no draw. An empty logits vector has no token: -1. Never a throw.
 */
export function sampleToken(logits: readonly number[], rand: Rand, options: SampleOptions = {}): number {
  const n = logits.length;
  if (n === 0) return -1;
  const temperature = options.temperature ?? 1;

  if (!(temperature > 0) || !Number.isFinite(temperature)) {
    let best = 0;
    let bestScore = logits[0]!;
    for (let i = 1; i < n; i++) {
      const score = logits[i]!;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  let max = -Infinity;
  for (let i = 0; i < n; i++) {
    const score = logits[i]!;
    if (score > max) max = score;
  }
  const weights = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const weight = Math.exp((logits[i]! - max) / temperature);
    weights[i] = weight;
    total += weight;
  }
  let draw = rand.float() * total;
  for (let i = 0; i < n; i++) {
    draw -= weights[i]!;
    if (draw < 0) return i;
  }
  return n - 1;
}
