/** Setu Forge — the row-split matmul of std.num (WP-5.3.1, "Row split").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. Branch mission
 * (seed): "Split the output rows of matmul across the pool, with the same numeric result as
 * the single-threaded kernel." This package's scope line: "Divide rows across workers." Its
 * acceptance line: "Same output as single-thread." This package's brief
 * (`ops/briefs/WP-5.3.1.md`): `src/stdlib/num/matmul.ts` — the row-split matmul over the
 * WP-5.2.1 pool, the single-threaded kernel kept beside it as the reference.
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "par for runs the
 * iterations in parallel and waits for all of them to finish"; "The body may only write to
 * distinct indices; a shared write is rejected by the checker" (E6021) — one worker owns each
 * output row. `docs/setu-plan/03-stdlib/sync.md`: error type LockError, "Every function that
 * can fail returns Result, never a panic." `docs/setu-plan/04-backends/js.md`: "| threads |
 * worker threads |". Work package: WP-5.3.1.
 *
 * What this module is
 * -------------------
 * An f64, row-major matrix and two kernels over it:
 *
 *   matrix(rows, cols, data?)      -> Result<Matrix, LockError>    an f64 row-major matrix
 *   matmul(a, b)                   -> Result<Matrix, LockError>    the single-threaded reference
 *   matmulRowSplit(a, b, pool, o?) -> Result<Matrix, LockError>    the same product, rows split
 *                                                                   across the pool's workers
 *
 * The row split
 * -------------
 * The output rows are divided into `min(pool.size, rows)` contiguous bands, one band per task
 * submitted to the WP-5.2.1 pool (`pool.submit`). Each task computes its band into the shared
 * output buffer and joins; the caller waits for every task (`par for ... waits for all of them
 * to finish`). The split depends only on `rows` and `pool.size`, so the same inputs give the
 * same band boundaries on every run.
 *
 * Same output as single-thread
 * ----------------------------
 * A worker sums the inner dimension in the same increasing order as the reference kernel, over
 * the same f64 values, and stores into the same row-major slot, so the product is bit-identical
 * to `matmul` — not "within a tolerance". Every output row is written by exactly one worker
 * (LANG-084's distinct-index rule, E6021): a band's rows are disjoint from every other band's,
 * and the optional `rowWrites` counter lets a caller check that (one int32 per output row, in a
 * SharedArrayBuffer; each count is 1 after a run).
 *
 * Errors
 * ------
 * Every function returns a Result, never a throw. The error value is std.sync's LockError:
 *
 *   kind "invalid"      a bad argument: a dimension that is not a non-negative integer, a data
 *                       length that is not rows * cols, a mismatched inner dimension
 *                       (a.cols !== b.rows), a row-write counter that is not one shared int32
 *                       per output row
 *   the pool's own kinds a submit or a join that fails (a shut-down pool, a task that throws)
 *                       is passed back as the pool reported it
 *
 * Out of scope here (their own packages): chunk sizing (WP-5.3.2), the parallel reduction and
 * the vector-matrix kernel (WP-5.3.3), the benchmark page (WP-5.3.4), the pool itself
 * (WP-5.2.x), the `par for` construct and its E6021 checker (LANG-084), SIMD, any plan document.
 */
import type { Result } from "../fs/read-at.js";
import { Pool, type LockError } from "../sync/pool.js";

/** The one code a LockError of std.sync carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** An f64 matrix in row-major order: `data[i * cols + j]` is the element at row i, column j. */
export interface Matrix {
  readonly rows: number;
  readonly cols: number;
  readonly data: Float64Array;
}

/** Options of the row-split kernel. */
export interface RowSplitOptions {
  /**
   * One int32 slot per output row, over a SharedArrayBuffer: the worker that writes a row
   * increments its slot once (Atomics), so a caller can check the E6021 rule — every output
   * row written exactly once. The matrix's rows are read and written by different workers.
   */
  readonly rowWrites?: Int32Array;
}

/** One band of output rows: the work one pool task does. */
interface RowBand {
  readonly a: Float64Array;
  readonly b: Float64Array;
  readonly out: Float64Array;
  readonly cols: number;
  readonly inner: number;
  readonly rowStart: number;
  readonly rowEnd: number;
  readonly rowWrites: Int32Array | null;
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

/**
 * A new f64 row-major matrix of `rows` by `cols`. `data` is copied into a fresh Float64Array;
 * with no data the matrix is zero-filled. A dimension that is not a non-negative integer, or a
 * data length that is not `rows * cols`, is an `invalid` LockError Result, never a throw.
 */
export function matrix(rows: number, cols: number, data?: ArrayLike<number>): Result<Matrix, LockError> {
  if (!isCount(rows) || !isCount(cols)) {
    return lockError("invalid", `matrix: rows and cols must be non-negative integers, got ${String(rows)} x ${String(cols)}`);
  }
  const length = rows * cols;
  if (data === undefined) return ok({ rows, cols, data: new Float64Array(length) });
  if (data.length !== length) {
    return lockError("invalid", `matrix: a ${rows} x ${cols} matrix needs ${length} elements, got ${data.length}`);
  }
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) out[i] = data[i]!;
  return ok({ rows, cols, data: out });
}

/** Check that `m` is a well-formed matrix; `what` names it in the message. */
function checkMatrix(m: Matrix, what: string): Result<Matrix, LockError> {
  if (m === null || typeof m !== "object") {
    return lockError("invalid", `${what}: not a matrix`);
  }
  if (!isCount(m.rows) || !isCount(m.cols)) {
    return lockError("invalid", `${what}: rows and cols must be non-negative integers`);
  }
  if (!(m.data instanceof Float64Array) || m.data.length !== m.rows * m.cols) {
    return lockError("invalid", `${what}: a ${m.rows} x ${m.cols} matrix needs ${m.rows * m.cols} f64 elements`);
  }
  return ok(m);
}

/** Check that `a` times `b` is defined: `a.cols === b.rows`, both well-formed. */
function checkProduct(a: Matrix, b: Matrix, what: string): Result<void, LockError> {
  const ca = checkMatrix(a, `${what}: a`);
  if (ca.tag === "err") return ca;
  const cb = checkMatrix(b, `${what}: b`);
  if (cb.tag === "err") return cb;
  if (a.cols !== b.rows) {
    return lockError("invalid", `${what}: a is ${a.rows} x ${a.cols} and b is ${b.rows} x ${b.cols}; a.cols must equal b.rows`);
  }
  return ok(undefined);
}

/**
 * The single-threaded kernel: the product `a * b` in row-major f64, the reference the row-split
 * kernel is checked against. It is also the one worker task's body — see `multiplyRowBand`.
 */
export function matmul(a: Matrix, b: Matrix): Result<Matrix, LockError> {
  const checked = checkProduct(a, b, "matmul");
  if (checked.tag === "err") return checked;
  const out = new Float64Array(a.rows * b.cols);
  const band: RowBand = {
    a: a.data,
    b: b.data,
    out,
    cols: b.cols,
    inner: a.cols,
    rowStart: 0,
    rowEnd: a.rows,
    rowWrites: null,
  };
  multiplyRowBand(band);
  return ok({ rows: a.rows, cols: b.cols, data: out });
}

/**
 * The body of one pool task: multiply the output rows `[rowStart, rowEnd)` of `a * b` into
 * `out`, and mark each of those rows as written.
 *
 * The pool sends a task as its own source (`pool.submit`), so this function reaches nothing
 * from this module's scope — only its argument and the worker's globals (`Atomics`). The inner
 * dimension is summed in increasing order, the same order as the single-threaded kernel, so a
 * row is bit-identical either way. A band writes only its own rows: no other band touches them
 * (LANG-084's distinct-index rule, E6021).
 */
export function multiplyRowBand(band: RowBand): number {
  const { a, b, out, cols, inner, rowStart, rowEnd, rowWrites } = band;
  for (let i = rowStart; i < rowEnd; i++) {
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let k = 0; k < inner; k++) sum += a[i * inner + k]! * b[k * cols + j]!;
      out[i * cols + j] = sum;
    }
    if (rowWrites !== null) Atomics.add(rowWrites, i, 1);
  }
  return rowEnd - rowStart;
}

/** A Float64Array over a fresh SharedArrayBuffer holding a copy of `src`. */
function sharedCopy(src: Float64Array): Float64Array {
  const buffer = new SharedArrayBuffer(src.byteLength);
  const view = new Float64Array(buffer);
  view.set(src);
  return view;
}

/**
 * The row-split kernel: the product `a * b` with the output rows divided across the pool's
 * workers. Rows go into `min(pool.size, rows)` contiguous bands, one band per task; every task
 * is joined before this returns (`par for ... waits for all of them to finish`), so the result
 * is the whole product. Same output as single-thread, bit for bit.
 *
 * With no rows to compute (a 0-row product) no task is submitted and an empty matrix is the
 * ok Result. A failing submit or join is the pool's own LockError Result; the tasks already
 * handed out are joined before returning, so no task outlives the call. A bad shape or a
 * `rowWrites` counter that is not one shared int32 per output row is an `invalid` Result.
 */
export function matmulRowSplit(
  a: Matrix,
  b: Matrix,
  pool: Pool,
  options: RowSplitOptions = {},
): Result<Matrix, LockError> {
  const checked = checkProduct(a, b, "matmulRowSplit");
  if (checked.tag === "err") return checked;
  const rows = a.rows;
  const cols = b.cols;
  const rowWrites = options.rowWrites;
  if (rowWrites !== undefined) {
    if (!(rowWrites instanceof Int32Array) || rowWrites.length !== rows) {
      return lockError("invalid", `matmulRowSplit: rowWrites must be one int32 per output row (${rows}), got ${rowWrites.length}`);
    }
    if (!(rowWrites.buffer instanceof SharedArrayBuffer)) {
      return lockError("invalid", "matmulRowSplit: rowWrites must live in a SharedArrayBuffer so the workers share it");
    }
  }

  const out = new Float64Array(new SharedArrayBuffer(rows * cols * 8));
  if (rows === 0 || cols === 0) return ok({ rows, cols, data: out });

  const sharedA = sharedCopy(a.data);
  const sharedB = sharedCopy(b.data);
  const workers = Math.max(1, Math.min(pool.size, rows));
  // One contiguous band per worker: the split depends only on `rows` and `pool.size`.
  const bandRows = Math.ceil(rows / workers);

  const jobs: { join(): Result<number, LockError> }[] = [];
  for (let rowStart = 0; rowStart < rows; rowStart += bandRows) {
    const rowEnd = Math.min(rows, rowStart + bandRows);
    const band: RowBand = {
      a: sharedA,
      b: sharedB,
      out,
      cols,
      inner: a.cols,
      rowStart,
      rowEnd,
      rowWrites: rowWrites ?? null,
    };
    const job = pool.submit(multiplyRowBand, band);
    if (job.tag === "err") {
      // Stop here: join what was handed out, so no task outlives this call.
      for (const started of jobs) started.join();
      return job;
    }
    jobs.push(job.value);
  }

  let failed: LockError | null = null;
  for (const job of jobs) {
    const joined = job.join();
    if (joined.tag === "err" && failed === null) failed = joined.error;
  }
  if (failed !== null) return { tag: "err", error: failed };

  return ok({ rows, cols, data: out });
}
