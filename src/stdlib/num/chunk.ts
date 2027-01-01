/** Setu Forge — chunk sizing for the parallel matmul of std.num (WP-5.3.2, "Chunk sizing").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. Branch mission
 * (seed): "Split the output rows of matmul across the pool, with the same numeric result as
 * the single-threaded kernel." This package's scope line: "Pick a chunk so each worker gets at
 * least one block." Its acceptance line: "No worker starves on a 512-row matmul."
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "par for runs the
 * iterations in parallel and waits for all of them to finish", "JS: Promise.all on chunks" —
 * the chunk is the unit of work; "The body may only write to distinct indices" (E6021) — a
 * chunk owns whole rows. `docs/setu-plan/03-stdlib/sync.md`: error type LockError, "Every
 * function that can fail returns Result, never a panic." `docs/setu-plan/04-backends/js.md`,
 * `ts.md`: "| threads | worker threads |". Work package: WP-5.3.2.
 *
 * What this module is
 * -------------------
 * The rule that turns a row count and a worker count into the chunks the pool runs:
 *
 *   chunkSize(rows, workers) -> Result<number, LockError>    rows in the largest chunk
 *   chunkRows(rows, workers) -> Result<Chunk[], LockError>   the row bands [start, end)
 *
 * The rule
 * --------
 * `n = min(workers, rows)` chunks — one per worker, but never more chunks than rows. The rows
 * are split as evenly as whole rows allow: `base = floor(rows / n)` rows each, and the first
 * `rows % n` chunks take one extra row. So every worker gets at least one row, the per-worker
 * counts differ by at most one, no chunk is empty, and a chunk size is never 0. 512 rows over
 * 4 workers is four chunks of 128; over 8 workers, eight of 64; 3 rows over 8 workers is three
 * chunks of 1; 0 rows is no chunks at all.
 *
 * A chunk is the unit the WP-5.2.2 work-stealing deque hands out, so an idle worker can take a
 * chunk another worker has not started — which is why the split stays even rather than giving
 * every worker one large band. WP-5.3.1's `matmulRowSplit` is the caller that runs the chunks.
 *
 * Errors
 * ------
 * Every function returns a Result, never a throw. A `workers` count that is not a positive
 * integer, or a `rows` count that is not a non-negative integer, is an `invalid` LockError
 * Result (std.sync's `{ kind: "invalid", code: "ELOCK", message }`).
 *
 * Out of scope here (their own packages): the row-split kernel itself (WP-5.3.1), the parallel
 * reduction / vector-matrix kernel (WP-5.3.3), the benchmark page (WP-5.3.4), the pool, deque
 * and thread-count flag (WP-5.2.x), the `par for` construct and its checker (LANG-084, E6021),
 * any plan document.
 */
import type { Result } from "../fs/read-at.js";
import type { LockError } from "../sync/pool.js";

/** The one code a LockError of std.sync carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** One chunk of output rows: the half-open band `[start, end)`. Never empty. */
export interface Chunk {
  readonly start: number;
  readonly end: number;
}

function ok<T>(value: T): Result<T, never> {
  return { tag: "ok", value };
}

function lockError(kind: LockError["kind"], message: string): Result<never, LockError> {
  return { tag: "err", error: { kind, code: LOCK_CODE, message } };
}

/** True when `n` is a non-negative integer. */
function isCount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

/** Check the two arguments of the rule; `what` names the caller in the message. */
function checkArgs(rows: number, workers: number, what: string): Result<void, LockError> {
  if (!isCount(rows)) {
    return lockError("invalid", `${what}: rows must be a non-negative integer, got ${String(rows)}`);
  }
  if (!isCount(workers) || workers === 0) {
    return lockError("invalid", `${what}: workers must be a positive integer, got ${String(workers)}`);
  }
  return ok(undefined);
}

/**
 * The number of rows in the largest chunk: `ceil(rows / min(workers, rows))`. Never 0 for a
 * positive row count — every worker gets at least one row, so no worker starves. With 0 rows
 * there is nothing to chunk and the size is 0 (and `chunkRows` gives no chunks at all).
 */
export function chunkSize(rows: number, workers: number): Result<number, LockError> {
  const checked = checkArgs(rows, workers, "chunkSize");
  if (checked.tag === "err") return checked;
  if (rows === 0) return ok(0);
  const n = Math.min(workers, rows);
  return ok(Math.ceil(rows / n));
}

/**
 * The chunks the pool runs: `min(workers, rows)` contiguous row bands covering `[0, rows)`.
 * The rows go as evenly as whole rows allow — `floor(rows / n)` each, the first `rows % n`
 * bands one row longer — so every band is non-empty, the band sizes differ by at most one,
 * and there are never more chunks than rows. 0 rows is an empty list, never an empty chunk.
 */
export function chunkRows(rows: number, workers: number): Result<Chunk[], LockError> {
  const checked = checkArgs(rows, workers, "chunkRows");
  if (checked.tag === "err") return checked;
  if (rows === 0) return ok([]);
  const n = Math.min(workers, rows);
  const base = Math.floor(rows / n);
  const extra = rows % n;
  const chunks: Chunk[] = [];
  let start = 0;
  for (let i = 0; i < n; i++) {
    const end = start + base + (i < extra ? 1 : 0);
    chunks.push({ start, end });
    start = end;
  }
  return ok(chunks);
}
