/** WP-5.2.3 acceptance test — the std.sync physical-core default pool size.
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. Branch mission
 * (seed): "A pool sized to the physical core count that keeps threads alive between tokens,
 * with a work-stealing queue for uneven rows." This package's brief
 * (`ops/briefs/WP-5.2.3.md`): "Read physical cores and default to that"; acceptance: "Default
 * is 4 on the reference laptop". `docs/setu-plan/03-stdlib/sync.md`: error type LockError,
 * "Every function that can fail returns Result, never a panic", "Every stable backend
 * provides this module; the shim is listed in 04-backends." `docs/setu-plan/04-backends/js.md`:
 * "| threads | worker threads |". Work package: WP-5.2.3.
 *
 * What this test is
 * -----------------
 * The acceptance test is "core default: the default pool size is the host core count":
 * with the core count stubbed to 4 (the reference laptop) the exported default is 4; with it
 * stubbed to 1 the default is 1; the value is read once; and a zero or missing count falls back
 * to 1 rather than 0 or a panic. The stub feeds `defaultPoolSize`, so the test proves the rule
 * and the default, not which host call the default reads — the host read is
 * `os.availableParallelism()` (a logical CPU count, see `cores.ts`).
 *
 * Sections of the test:
 *   1. "core default: the default pool size is the host core count" — the acceptance test
 *      (metric: Setting 1): a reader stubbed to 4 gives a default of 4, a reader stubbed to 1
 *      gives 1, the reader is called once per call, and a 0, a missing value, a NaN or a
 *      reader that throws all fall back to 1 — never 0 and never a panic;
 *   2. "cores: the host core count is read once and cached" — a `coreCountSource` reader is
 *      called once however often it is asked, `availableCoreCount()` is a positive integer and
 *      stable across calls, and `defaultPoolSize()` with no reader is that count;
 *   3. "cores: Pool.new() with no size defaults to the host core count" — the pool's
 *      default size is `defaultPoolSize()`, so a caller that names no size gets the host
 *      core count rather than a code literal.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { availableParallelism } from "node:os";

import {
  FALLBACK_POOL_SIZE,
  REFERENCE_LAPTOP_CORES,
  coreCountSource,
  defaultPoolSize,
  normalizeCoreCount,
  availableCoreCount,
} from "../../../src/stdlib/sync/cores.js";
import { Pool } from "../../../src/stdlib/sync/pool.js";

/** The reference laptop of the seed acceptance line: 4 cores. */
const STUBBED_CORES = REFERENCE_LAPTOP_CORES;

test("core default: the default pool size is the host core count", () => {
  // The reference laptop: the reader reports 4 cores, and the default is 4.
  let reads = 0;
  const stub = (): number => {
    reads++;
    return STUBBED_CORES;
  };
  const size = defaultPoolSize(stub);
  assert.equal(size, 4, "the default pool size is the stubbed core count (4)");
  assert.equal(reads, 1, "the core count is read once per default, not once per worker");

  // One core: the default is 1.
  assert.equal(defaultPoolSize(() => 1), 1, "a one-core machine defaults to a pool of 1");

  // A zero, a missing value, a NaN, a negative and a throwing reader all fall back to 1 —
  // never 0 and never a panic ("Every function that can fail returns Result, never a panic").
  assert.equal(defaultPoolSize(() => 0), FALLBACK_POOL_SIZE, "a zero core count falls back to 1");
  assert.equal(defaultPoolSize(() => undefined as unknown as number), FALLBACK_POOL_SIZE, "a missing core count falls back to 1");
  assert.equal(defaultPoolSize(() => Number.NaN), FALLBACK_POOL_SIZE, "a NaN core count falls back to 1");
  assert.equal(defaultPoolSize(() => -4), FALLBACK_POOL_SIZE, "a negative core count falls back to 1");
  assert.doesNotThrow(() => {
    assert.equal(
      defaultPoolSize(() => {
        throw new Error("the host refused the core count");
      }),
      FALLBACK_POOL_SIZE,
      "a reader that throws falls back to 1, never a throw",
    );
  });

  // The value is read once: a reader is called once however many times the default is asked.
  let sourceReads = 0;
  const once = coreCountSource(() => {
    sourceReads++;
    return STUBBED_CORES;
  });
  assert.equal(once(), 4);
  assert.equal(once(), 4);
  assert.equal(sourceReads, 1, "the core count source reads the host once and caches it");
  assert.equal(defaultPoolSize(once), 4, "the cached value is the default pool size");
  assert.equal(sourceReads, 1, "asking for the default again does not read the host again");

  // normalizeCoreCount is the rule the default applies, on its own.
  assert.equal(normalizeCoreCount(4), 4);
  assert.equal(normalizeCoreCount(0), 1);
  assert.equal(normalizeCoreCount(undefined), 1);
  assert.equal(normalizeCoreCount(3.7), 3);
});

test("cores: the host core count is read once and cached", () => {
  const first = availableCoreCount();
  const second = availableCoreCount();
  assert.equal(typeof first, "number");
  assert.ok(Number.isInteger(first) && first >= 1, `the host core count is a positive integer, got ${first}`);
  assert.equal(first, second, "the host core count is cached: the same value every call");
  assert.equal(
    first,
    normalizeCoreCount(availableParallelism()),
    "the host read is os.availableParallelism() (the logical CPU count Node exposes), normalised",
  );
  assert.equal(defaultPoolSize(), first, "defaultPoolSize() with no reader is the host core count");
});

test("cores: Pool.new() with no size defaults to the host core count", () => {
  const made = Pool.new();
  assert.equal(made.tag, "ok", `Pool.new() with no size is an ok Result, got ${JSON.stringify(made)}`);
  if (made.tag !== "ok") return;
  const pool = made.value;
  try {
    assert.equal(pool.size, defaultPoolSize(), "the pool's default size is defaultPoolSize()");
    assert.equal(pool.size, normalizeCoreCount(availableParallelism()));
  } finally {
    pool.shutdown();
  }
});
