/** Setu Forge — the std.sync physical-core default pool size (WP-5.2.3, "Physical core default").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. Branch mission
 * (seed): "A pool sized to the physical core count that keeps threads alive between tokens,
 * with a work-stealing queue for uneven rows." This package's brief (`ops/briefs/WP-5.2.3.md`):
 * "Read physical cores and default to that"; acceptance: "Default is 4 on the reference
 * laptop". `docs/setu-plan/03-stdlib/sync.md`: "| Effects | none |", "| Error type | LockError |",
 * "Every function that can fail returns Result, never a panic." `docs/setu-plan/04-backends/js.md`:
 * "| threads | worker threads |". Work package: WP-5.2.3.
 *
 * What this module is
 * -------------------
 * The default size of the std.sync thread pool (WP-5.2.1): the number of CPUs the process may
 * run on — a logical CPU count, affinity- and container-quota-aware — read once and cached,
 * with a fallback of 1.
 *
 *   availableCoreCount()       -> number   the host's core count (logical CPUs), read once and cached
 *   defaultPoolSize(read?)     -> number   the default pool size (normalised, >= 1)
 *   coreCountSource(read?)     -> CoreReader   a reader that reads the host once and caches it
 *   normalizeCoreCount(value)  -> number   the rule: a positive integer, or 1
 *   FALLBACK_POOL_SIZE = 1, REFERENCE_LAPTOP_CORES = 4
 *
 * Why `os.availableParallelism()`
 * --------------------------------
 * Node exposes no physical-core count: `os.cpus()` and `os.availableParallelism()` both
 * report logical CPUs (the brief's open question). `os.availableParallelism()` is the one
 * that respects what the process is actually allowed to run on — a CPU affinity mask, a
 * container CPU quota, a cgroup limit — so it is the count the pool should be sized to;
 * `os.cpus().length` would size the pool to the host's logical CPUs and oversubscribe a
 * container. When it is missing (an older runtime) the read falls back to `os.cpus().length`,
 * and when that is missing or fails too, to 1. A host read is not an effect the module
 * declares (`sync.md` "| Effects | none |") and it cannot fail the caller: a read that throws
 * or returns nothing falls back to 1, never a panic and never a pool of 0.
 *
 * The exported reader is named `availableCoreCount`, not `physicalCoreCount`: the value is a
 * logical CPU count (what the process may run on), and the name must not assert otherwise.
 *
 * Out of scope (brief): the pool itself (WP-5.2.1), the work-stealing deque (WP-5.2.2) and the
 * manifest setting that overrides the default (WP-5.2.4).
 */
import { availableParallelism, cpus } from "node:os";

/** The smallest pool there can be: one worker. A zero or missing core count falls back to this. */
export const FALLBACK_POOL_SIZE = 1;

/** The reference laptop of the seed acceptance line ("Default is 4 on the reference laptop"). */
export const REFERENCE_LAPTOP_CORES = 4;

/** Reads a core count from somewhere: the host, or a stub in a test. */
export type CoreReader = () => number;

/** The rule the default applies: a positive whole number of cores, otherwise the fallback of 1. */
export function normalizeCoreCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return FALLBACK_POOL_SIZE;
  const cores = Math.floor(value);
  return cores >= 1 ? cores : FALLBACK_POOL_SIZE;
}

/** The host's own read: `os.availableParallelism()`, then `os.cpus().length`, then nothing. */
function hostCoreCount(): number {
  try {
    const parallelism: unknown = (availableParallelism as (() => number) | undefined)?.();
    if (typeof parallelism === "number" && Number.isFinite(parallelism) && parallelism >= 1) {
      return Math.floor(parallelism);
    }
  } catch {
    // fall through to the next read
  }
  try {
    const count = cpus().length;
    if (count >= 1) return count;
  } catch {
    // fall through to the fallback
  }
  return FALLBACK_POOL_SIZE;
}

/**
 * Wrap a reader so it reads once: the first call reads, every later call gets the cached
 * normalised value. The core count does not change under a running process.
 */
export function coreCountSource(read: CoreReader = hostCoreCount): CoreReader {
  let cached: number | undefined;
  return () => {
    if (cached === undefined) {
      let raw: unknown;
      try {
        raw = read();
      } catch {
        raw = undefined;
      }
      cached = normalizeCoreCount(raw);
    }
    return cached;
  };
}

/** The host's core count, read once per process and cached. */
const hostCores: CoreReader = coreCountSource(hostCoreCount);

/** The host's core count: the logical CPUs the process may run on (affinity and container
 * quota aware), read once, cached, normalised, never 0 and never a throw. */
export function availableCoreCount(): number {
  return hostCores();
}

/**
 * The default std.sync pool size: the host core count (logical CPUs the process may run on),
 * or 1 when the count is zero or missing. `read` is for a test stub — the host read is
 * `availableCoreCount`.
 */
export function defaultPoolSize(read: CoreReader = hostCores): number {
  let raw: unknown;
  try {
    raw = read();
  } catch {
    raw = undefined;
  }
  return normalizeCoreCount(raw);
}
