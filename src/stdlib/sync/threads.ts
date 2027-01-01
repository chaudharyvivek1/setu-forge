/** Setu Forge — the std.sync thread-count flag (WP-5.2.4, "Thread-count flag").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.2 "Thread pool", risk high. Branch mission (seed):
 * "A pool sized to the physical core count that keeps threads alive between tokens, with a
 * work-stealing queue for uneven rows." This package's brief (`ops/briefs/WP-5.2.4.md`):
 * "-t N on the CLI and in the API"; acceptance: "Values 1 to 8 accepted."
 * `docs/setu-plan/03-stdlib/sync.md`: "| Effects | none |", "| Error type | LockError |",
 * "Every function that can fail returns Result, never a panic."
 * `docs/setu-plan/03-stdlib/cli.md`: "Command-line parsing with typed options."
 * Work package: WP-5.2.4.
 *
 * What this module is
 * -------------------
 * The thread count a std.sync pool is sized to when the caller names one: the `-t N` /
 * `--threads N` flag of `setuc run`, and the same parse in the API.
 *
 *   parseThreadCount(raw)      -> Result<number, LockError>   one flag value: a whole number 1..8
 *   resolveThreadCount(flag?)  -> Result<number, LockError>   the flag, or the core default
 *   setThreadCount(count)      -> void                        record the count for this process
 *   activeThreadCount()        -> number                      the count the pool sizes to now
 *   resetThreadCount()         -> void                        back to the core default
 *   MIN_THREAD_COUNT = 1, MAX_THREAD_COUNT = 8
 *
 * The rule
 * --------
 * A thread count is a whole number from 1 to 8 (the seed's "Values 1 to 8 accepted"), written
 * in decimal digits: `0`, `9`, `-1`, `2.5`, `abc`, `1e1` and the empty string are all refused,
 * never clamped and never rounded. A refused value is a LockError Result — `kind: "invalid"`,
 * `code: "ELOCK"`, a message — and never a throw (`sync.md` "Every function that can fail
 * returns Result, never a panic"). No flag at all is not a failure: the default is the
 * CPU-count default of WP-5.2.3, `defaultPoolSize()` in `cores.ts` — a logical (available) CPU
 * count, affinity- and container-quota aware.
 *
 * Where the count goes
 * --------------------
 * `setThreadCount` records the count in the process (`activeThreadCount()` reads it back, and
 * falls back to `defaultPoolSize()` when no flag was given). The CLI's `run` command sets it
 * from the flag before the program runs, and `Pool.new()` with no size is sized to it:
 * `Pool.new()` in `src/stdlib/sync/pool.ts` defaults to `activeThreadCount()`, so `-t N`
 * reaches the pool.
 *
 * What is not here
 * ----------------
 * The pool and its submit/shutdown (WP-5.2.1), the work-stealing deque (WP-5.2.2), the
 * CPU-count default (WP-5.2.3, which this module reads), parallel matmul (WP-5.3.x), any
 * manifest setting, the WP-5.1.x primitives and the agent scheduler `src/runtime/scheduler.ts`.
 */
import type { Result } from "../fs/read-at.js";
import { defaultPoolSize } from "./cores.js";

/** The smallest thread count the flag accepts: one worker. */
export const MIN_THREAD_COUNT = 1;

/** The largest thread count the flag accepts: eight (the seed's "Values 1 to 8 accepted"). */
export const MAX_THREAD_COUNT = 8;

/** The one code a LockError carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** What kind of failure a LockError of the thread count is. Only one: a value it will not take. */
export type ThreadCountErrorKind = "invalid";

/** The error value of std.sync: what failed and a message. Same shape as `pool.ts`'s LockError. */
export interface LockError {
  readonly kind: ThreadCountErrorKind;
  readonly code: string;
  readonly message: string;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function lockError(message: string): Result<never, LockError> {
  return { tag: "err", error: { kind: "invalid", code: LOCK_CODE, message } };
}

/** The range, written once for every message. */
const RANGE = `${MIN_THREAD_COUNT} to ${MAX_THREAD_COUNT}`;

/**
 * Parse one thread-count value: a whole number from 1 to 8 in decimal digits. Anything else —
 * zero, nine, a negative, a fraction, a word, the empty string — is an `invalid` LockError
 * Result. Never throws, never clamps.
 */
export function parseThreadCount(raw: string): Result<number, LockError> {
  if (typeof raw !== "string") {
    return lockError(`thread count is missing; expected a whole number from ${RANGE}`);
  }
  const text = raw.trim();
  if (text === "") {
    return lockError(`thread count is missing; expected a whole number from ${RANGE}`);
  }
  if (!/^[0-9]+$/.test(text)) {
    return lockError(`thread count '${raw}' is not a whole number; expected a whole number from ${RANGE}`);
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < MIN_THREAD_COUNT || value > MAX_THREAD_COUNT) {
    return lockError(`thread count ${text} is outside ${MIN_THREAD_COUNT} to ${MAX_THREAD_COUNT}`);
  }
  return ok(value);
}

/**
 * The thread count the pool is sized to: the flag's value when one was given (parsed and
 * validated by `parseThreadCount`), otherwise the CPU-count default of `cores.ts`.
 */
export function resolveThreadCount(flag: string | undefined): Result<number, LockError> {
  if (flag === undefined) return ok(defaultPoolSize());
  return parseThreadCount(flag);
}

/** The environment variable `setuc run` hands the count to the program's child process in. */
export const THREAD_COUNT_ENV = "SETU_THREAD_COUNT";

/** The count the last accepted flag named; undefined means no flag has been accepted yet. */
let active: number | undefined;

/**
 * Record the thread count for this process. A count the flag would refuse is ignored (the
 * active count is left as it was) — this never throws and never clamps.
 */
export function setThreadCount(count: number): void {
  const parsed = parseThreadCount(String(count));
  if (parsed.tag === "ok") active = parsed.value;
}

/**
 * The count `setuc run` carried into this process's environment, when it is a value the flag
 * would accept; undefined otherwise (the child then falls back to its own CPU-count default).
 */
function envThreadCount(): number | undefined {
  const raw = process.env[THREAD_COUNT_ENV];
  if (raw === undefined) return undefined;
  const parsed = parseThreadCount(raw);
  return parsed.tag === "ok" ? parsed.value : undefined;
}

/**
 * The thread count the pool sizes to now: the accepted flag, or the count the CLI handed this
 * process in `SETU_THREAD_COUNT`, or the CPU-count default.
 */
export function activeThreadCount(): number {
  return active ?? envThreadCount() ?? defaultPoolSize();
}

/** The count a flag recorded in this process, or undefined when no flag was given. */
export function recordedThreadCount(): number | undefined {
  return active;
}

/** Forget the recorded count: back to the CPU-count default. */
export function resetThreadCount(): void {
  active = undefined;
}
