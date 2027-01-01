/** Setu Forge — the parallel reduction of std.num (WP-5.3.3, "Parallel reduction"; the fixed
 * reduction order is WP-5.5.1, "Fixed reduction order").
 *
 * Plan: `ops/ROADMAP-PHASE-4-5.md` — branch 5.3 "parallel matmul", risk high. This package's
 * scope line: "Parallel dot products for vector-matrix." Its acceptance line: "Parity within
 * 1e-5." Its brief (`ops/briefs/WP-5.3.3.md`): `src/stdlib/num/reduce.ts` — the parallel dot
 * product and the vector-matrix reduction over the WP-5.2.1 pool, the single-threaded kernel
 * kept beside it as the reference.
 * `docs/setu-plan/01-language/reference/parallel-for.md` (LANG-084): "par for runs the
 * iterations in parallel and waits for all of them to finish"; "The body may only write to
 * distinct indices; a shared write is rejected by the checker" (E6021) — a reduction has one
 * accumulator, so each worker sums its own partial and the partials are summed after the join,
 * never into one shared accumulator. `docs/setu-plan/03-stdlib/sync.md`: error type LockError,
 * "Every function that can fail returns Result, never a panic." Work package: WP-5.3.3.
 *
 * What this module is
 * -------------------
 * An f64 vector and two reductions over it:
 *
 *   vector(length, data?)          -> Result<Vector, LockError>     an f64 vector
 *   dot(a, b)                      -> Result<number, LockError>     the single-threaded reference
 *   dotParallel(a, b, pool)        -> Result<number, LockError>     the dot product, elements split
 *                                                                   across the pool's workers
 *   matVec(m, v)                   -> Result<Vector, LockError>     the single-threaded reference
 *                                                                   (one dot product per row)
 *   matVecParallel(m, v, pool, o?) -> Result<Vector, LockError>     the same product, output rows
 *                                                                   split across the pool's workers
 *
 * The reduction
 * -------------
 * `dotParallel` reduces the elements in a fixed order (WP-5.5.1, "Fixed reduction order"): the
 * elements are cut into fixed blocks of `REDUCTION_BLOCK` (64) elements, each block is summed
 * in increasing index order, and the block sums are combined by a pairwise binary tree in
 * index order (`combineFixed`). The blocks and the tree depend only on `length` — never on
 * `pool.size`, never on which worker finishes first — so the result is the same bits at 1, 2
 * or 4 workers and equals the single-threaded `dotFixed(a, b)`. The blocks go to the WP-5.2.1
 * pool (`pool.submit`) in contiguous runs, one run per task, and each task returns its block
 * sums; after every task has joined (`par for ... waits for all of them to finish`) the
 * partials are put back in block order and combined — there is no atomic accumulator (E6021:
 * the body writes no shared index; the partial is the task's own return value).
 *
 * Fixed order (WP-5.5.1)
 * ----------------------
 *   REDUCTION_BLOCK = 64                          the fixed block size
 *   fixedBlocks(length)    -> {start, end}[]      the fixed block boundaries of a length
 *   dotBlock(block)        -> number              one block, summed in increasing index order
 *   combineFixed(partials) -> number              the pairwise tree over the partials
 *   dotFixed(a, b)         -> Result<number>      the fixed-order dot product, single-threaded
 *   dotParallel(a, b, pool)                       the same fixed order over the pool
 *
 * `matVecParallel` is the vector-matrix reduction: `out[i] = dot(row i of m, v)`. The output
 * rows go into `min(pool.size, m.rows)` contiguous bands, one band per task, and each task
 * writes only its own rows of the shared output buffer — the E6021 distinct-index rule holds
 * for every row. A row is summed in the same increasing order as the reference kernel, so
 * `matVecParallel` is bit-identical to `matVec`; the optional `rowWrites` counter lets a
 * caller check that each output row was written exactly once.
 *
 * Parity
 * ------
 * A parallel sum groups its terms differently from the single-threaded sum, so the last bits
 * of an f64 sum can differ. The acceptance bar is parity within 1e-5 against the
 * single-threaded kernel at 1, 2 and 4 workers; small integers are exact. With the fixed
 * order (WP-5.5.1) `dotParallel` is bit-identical to `dotFixed` at every worker count, so
 * "token ids match at 1 and 4 threads" — the logits the sampling step draws from are the same
 * bits.
 *
 * Errors
 * ------
 * Every function returns a Result, never a throw. The error value is std.sync's LockError:
 *
 *   kind "invalid"      a bad argument: a length that is not a non-negative integer, a data
 *                       length that is not the vector's length, vectors of different lengths,
 *                       a matrix whose data is not rows * cols f64 elements, a vector whose
 *                       length is not the matrix's column count, a `rowWrites` counter that is
 *                       not one shared int32 per output row, a `pool` that is not a pool
 *   the pool's own kinds a submit or a join that fails (a shut-down pool, a task that throws)
 *                       is passed back as the pool reported it
 *
 * Out of scope here (their own packages): the row split (WP-5.3.1), chunk sizing (WP-5.3.2),
 * the benchmark page (WP-5.3.4), the pool, deque and thread-count flag (WP-5.2.x), the
 * std.sync primitives (WP-5.1.x), atomics and memory ordering (WP-5.4.x), the `par for`
 * construct and its checker (LANG-084, E6021), SIMD, any plan document.
 */
import type { Result } from "../fs/read-at.js";
import type { Matrix } from "./matmul.js";
import { Pool, type LockError } from "../sync/pool.js";

/** The one code a LockError of std.sync carries; `kind` says which failure it is. */
const LOCK_CODE = "ELOCK";

/** An f64 vector: `data[i]` is element i. */
export interface Vector {
  readonly length: number;
  readonly data: Float64Array;
}

/** Options of the parallel vector-matrix reduction. */
export interface MatVecOptions {
  /**
   * One int32 slot per output row, over a SharedArrayBuffer: the worker that writes a row
   * increments its slot once (Atomics), so a caller can check the E6021 rule — every output
   * row written exactly once. The output rows are written by different workers.
   */
  readonly rowWrites?: Int32Array;
}

/** One band of elements of a dot product: the work one pool task does. */
interface DotBand {
  readonly a: Float64Array;
  readonly b: Float64Array;
  readonly start: number;
  readonly end: number;
}

/** One band of output rows of a matrix x vector product: the work one pool task does. */
interface MatVecBand {
  readonly m: Float64Array;
  readonly v: Float64Array;
  readonly out: Float64Array;
  readonly cols: number;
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
 * A new f64 vector of `length` elements. `data` is copied into a fresh Float64Array; with no
 * data the vector is zero-filled. A length that is not a non-negative integer, or a data
 * length that is not `length`, is an `invalid` LockError Result, never a throw.
 */
export function vector(length: number, data?: ArrayLike<number>): Result<Vector, LockError> {
  if (!isCount(length)) {
    return lockError("invalid", `vector: the length must be a non-negative integer, got ${String(length)}`);
  }
  if (data === undefined) return ok({ length, data: new Float64Array(length) });
  if (data.length !== length) {
    return lockError("invalid", `vector: a vector of ${length} elements needs ${length} values, got ${data.length}`);
  }
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) out[i] = data[i]!;
  return ok({ length, data: out });
}

/** Check that `v` is a well-formed vector; `what` names it in the message. */
function checkVector(v: Vector, what: string): Result<Vector, LockError> {
  if (v === null || typeof v !== "object") {
    return lockError("invalid", `${what}: not a vector`);
  }
  if (!isCount(v.length)) {
    return lockError("invalid", `${what}: the length must be a non-negative integer`);
  }
  if (!(v.data instanceof Float64Array) || v.data.length !== v.length) {
    return lockError("invalid", `${what}: a vector of ${v.length} elements needs ${v.length} f64 elements`);
  }
  return ok(v);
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

/** Check that `pool` looks like a WP-5.2.1 pool: a positive `size` and a `submit` function. */
function checkPool(pool: Pool, what: string): Result<Pool, LockError> {
  if (pool === null || typeof pool !== "object" || typeof pool.submit !== "function" || !isCount(pool.size) || pool.size < 1) {
    return lockError("invalid", `${what}: the pool must be a Pool of at least one worker`);
  }
  return ok(pool);
}

/** Check that two vectors can be dotted: both well-formed and the same length. */
function checkPair(a: Vector, b: Vector, what: string): Result<void, LockError> {
  const ca = checkVector(a, `${what}: a`);
  if (ca.tag === "err") return ca;
  const cb = checkVector(b, `${what}: b`);
  if (cb.tag === "err") return cb;
  if (a.length !== b.length) {
    return lockError("invalid", `${what}: a has ${a.length} elements and b has ${b.length}; they must be the same length`);
  }
  return ok(undefined);
}

/** Check that `m` times `v` is defined: a well-formed matrix and a vector of `m.cols` elements. */
function checkMatVec(m: Matrix, v: Vector, what: string): Result<void, LockError> {
  const cm = checkMatrix(m, `${what}: m`);
  if (cm.tag === "err") return cm;
  const cv = checkVector(v, `${what}: v`);
  if (cv.tag === "err") return cv;
  if (v.length !== m.cols) {
    return lockError("invalid", `${what}: the matrix has ${m.cols} columns and the vector has ${v.length} elements`);
  }
  return ok(undefined);
}

/** A Float64Array over a fresh SharedArrayBuffer holding a copy of `src`. */
function sharedCopy(src: Float64Array): Float64Array {
  const buffer = new SharedArrayBuffer(src.byteLength);
  const view = new Float64Array(buffer);
  view.set(src);
  return view;
}

/**
 * The single-threaded reference dot product: the sum of `a[i] * b[i]` over `i` in increasing
 * order. Also the body of one dot band with the band set to the whole vector.
 */
export function dot(a: Vector, b: Vector): Result<number, LockError> {
  const checked = checkPair(a, b, "dot");
  if (checked.tag === "err") return checked;
  return ok(dotBand({ a: a.data, b: b.data, start: 0, end: a.length }));
}

/**
 * The body of one pool task: sum `a[i] * b[i]` over the band `[start, end)` in increasing
 * order and return the partial. The pool sends a task as its own source (`pool.submit`), so
 * this function reaches nothing from this module's scope — only its argument. It writes no
 * shared index: the partial is the task's return value (E6021).
 */
export function dotBand(band: DotBand): number {
  const { a, b, start, end } = band;
  let sum = 0;
  for (let i = start; i < end; i++) sum += a[i]! * b[i]!;
  return sum;
}

/**
 * The fixed block size of the fixed-order reduction (WP-5.5.1): the elements are cut into
 * blocks of this many elements before anything is summed. A constant, never derived from the
 * worker count, so the block boundaries are the same at 1, 2 or 4 workers.
 */
export const REDUCTION_BLOCK = 64;

/** One fixed block of a dot product: the work one pool task does in the fixed-order reduction. */
export interface DotBlock {
  readonly a: Float64Array;
  readonly b: Float64Array;
  readonly start: number;
  readonly end: number;
}

/** One block boundary: elements `[start, end)` of the fixed order. */
export interface BlockBound {
  readonly start: number;
  readonly end: number;
}

/**
 * The fixed block boundaries of a reduction over `length` elements: blocks of `REDUCTION_BLOCK`
 * elements in index order, the last one short. Depends only on `length` — not on the pool, not
 * on the worker count.
 */
export function fixedBlocks(length: number): BlockBound[] {
  const out: BlockBound[] = [];
  for (let start = 0; start < length; start += REDUCTION_BLOCK) {
    out.push({ start, end: Math.min(length, start + REDUCTION_BLOCK) });
  }
  return out;
}

/**
 * The body of one fixed block: the sum of `a[i] * b[i]` over `[start, end)` in increasing index
 * order. The same arithmetic at every worker count, so the block's partial is the same bits.
 */
export function dotBlock(block: DotBlock): number {
  const { a, b, start, end } = block;
  let sum = 0;
  for (let i = start; i < end; i++) sum += a[i]! * b[i]!;
  return sum;
}

/**
 * The fixed-order combination: a pairwise binary tree over the partials in index order — level
 * by level, adjacent pairs summed, an odd last partial carried up unchanged. No partials is 0.
 * The tree shape depends only on the number of partials, so the same partials always combine to
 * the same bits.
 */
export function combineFixed(partials: readonly number[]): number {
  if (partials.length === 0) return 0;
  let level: number[] = partials.slice();
  while (level.length > 1) {
    const next: number[] = [];
    for (let i = 0; i + 1 < level.length; i += 2) next.push(level[i]! + level[i + 1]!);
    if (level.length % 2 === 1) next.push(level[level.length - 1]!);
    level = next;
  }
  return level[0]!;
}

/**
 * The fixed-order dot product of two arrays, single-threaded: the fixed blocks of
 * `fixedBlocks`, each summed by `dotBlock`, combined by `combineFixed`. The same value
 * `dotParallel` returns at any worker count.
 */
export function dotFixedArray(a: Float64Array, b: Float64Array): number {
  const partials: number[] = [];
  for (let start = 0; start < a.length; start += REDUCTION_BLOCK) {
    partials.push(dotBlock({ a, b, start, end: Math.min(a.length, start + REDUCTION_BLOCK) }));
  }
  return combineFixed(partials);
}

/**
 * The fixed-order dot product, single-threaded: the reference `dotParallel` agrees with bit for
 * bit at every worker count (WP-5.5.1). Same checks as `dot`: a bad vector or two vectors of
 * different lengths is an `invalid` LockError Result, never a throw.
 */
export function dotFixed(a: Vector, b: Vector): Result<number, LockError> {
  const checked = checkPair(a, b, "dotFixed");
  if (checked.tag === "err") return checked;
  return ok(dotFixedArray(a.data, b.data));
}

/** One task of the fixed-order parallel dot product: the block sums of blocks `[blockStart,
 * blockEnd)`. The pool sends a task as its own source (`pool.submit`), so it reaches nothing
 * from this module's scope — the block size travels in the argument. */
interface DotBlockRun {
  readonly a: Float64Array;
  readonly b: Float64Array;
  readonly blockSize: number;
  readonly blockStart: number;
  readonly blockEnd: number;
}

/** The body of one pool task of the fixed-order reduction: the block sums, in block order. */
export function dotBlockRun(run: DotBlockRun): number[] {
  const { a, b, blockSize, blockStart, blockEnd } = run;
  const out: number[] = [];
  for (let k = blockStart; k < blockEnd; k++) {
    const start = k * blockSize;
    const end = Math.min(a.length, start + blockSize);
    let sum = 0;
    for (let i = start; i < end; i++) sum += a[i]! * b[i]!;
    out.push(sum);
  }
  return out;
}

/**
 * The parallel dot product in the fixed order (WP-5.5.1): the elements are cut into fixed
 * blocks of `REDUCTION_BLOCK` elements (`fixedBlocks`), the blocks are handed to the WP-5.2.1
 * pool (`pool.submit`) in contiguous runs, one run per task, each task returns the sums of its
 * blocks in block order, every task is joined before this returns, and the partials are put
 * back in block order and combined by the fixed tree (`combineFixed`).
 *
 * The blocks and the tree depend only on `length`, so the result is the same bits at 1, 2 or 4
 * workers — bit-identical to `dotFixed(a, b)`, and therefore the same logits and the same
 * token ids at any thread count. The same input twice gives the same result; there is no
 * atomic accumulator (E6021: the partial is the task's own return value). An empty vector is 0
 * with no task submitted.
 *
 * A bad vector, vectors of different lengths or a bad pool is an `invalid` LockError Result; a
 * failing submit or join is the pool's own LockError Result. A task already handed out is
 * joined before returning, so no task outlives the call.
 */
export function dotParallel(a: Vector, b: Vector, pool: Pool): Result<number, LockError> {
  const checked = checkPair(a, b, "dotParallel");
  if (checked.tag === "err") return checked;
  const cp = checkPool(pool, "dotParallel");
  if (cp.tag === "err") return cp;
  const length = a.length;
  if (length === 0) return ok(0);

  const sharedA = sharedCopy(a.data);
  const sharedB = sharedCopy(b.data);
  const blocks = Math.ceil(length / REDUCTION_BLOCK);
  // The runs of blocks handed to the workers depend on `pool.size`; the blocks themselves and
  // the combination of their sums do not.
  const workers = Math.max(1, Math.min(pool.size, blocks));
  const blocksPerWorker = Math.ceil(blocks / workers);

  const jobs: { join(): Result<number[], LockError> }[] = [];
  for (let blockStart = 0; blockStart < blocks; blockStart += blocksPerWorker) {
    const blockEnd = Math.min(blocks, blockStart + blocksPerWorker);
    const job = pool.submit(dotBlockRun, {
      a: sharedA,
      b: sharedB,
      blockSize: REDUCTION_BLOCK,
      blockStart,
      blockEnd,
    });
    if (job.tag === "err") {
      // Stop here: join what was handed out, so no task outlives this call.
      for (const started of jobs) started.join();
      return job;
    }
    jobs.push(job.value);
  }

  // Joined in submission order: the partials land in block order whatever order the workers
  // finish in.
  const partials: number[] = [];
  let failed: LockError | null = null;
  for (const job of jobs) {
    const joined = job.join();
    if (joined.tag === "err") {
      if (failed === null) failed = joined.error;
    } else {
      for (const partial of joined.value) partials.push(partial);
    }
  }
  if (failed !== null) return { tag: "err", error: failed };

  return ok(combineFixed(partials));
}

/**
 * The single-threaded reference vector-matrix reduction: `out[i] = dot(row i of m, v)`, one
 * dot product per row, summed in increasing column order. Also the body of one row band with
 * the band set to every row.
 */
export function matVec(m: Matrix, v: Vector): Result<Vector, LockError> {
  const checked = checkMatVec(m, v, "matVec");
  if (checked.tag === "err") return checked;
  const out = new Float64Array(m.rows);
  matVecRowBand({ m: m.data, v: v.data, out, cols: m.cols, rowStart: 0, rowEnd: m.rows, rowWrites: null });
  return ok({ length: m.rows, data: out });
}

/**
 * The body of one pool task: for each output row `i` in `[rowStart, rowEnd)`, compute
 * `out[i] = sum_k m[i * cols + k] * v[k]` in increasing order, and mark the row as written.
 *
 * The pool sends a task as its own source (`pool.submit`), so this function reaches nothing
 * from this module's scope — only its argument and the worker's globals (`Atomics`). A band
 * writes only its own rows: no other band touches them (E6021's distinct-index rule), and the
 * sum runs in the same order as `matVec`, so a row is bit-identical either way.
 */
export function matVecRowBand(band: MatVecBand): number {
  const { m, v, out, cols, rowStart, rowEnd, rowWrites } = band;
  for (let i = rowStart; i < rowEnd; i++) {
    let sum = 0;
    for (let k = 0; k < cols; k++) sum += m[i * cols + k]! * v[k]!;
    out[i] = sum;
    if (rowWrites !== null) Atomics.add(rowWrites, i, 1);
  }
  return rowEnd - rowStart;
}

/**
 * The parallel vector-matrix reduction: `out[i] = dot(row i of m, v)` with the output rows
 * divided across the pool's workers. Rows go into `min(pool.size, m.rows)` contiguous bands,
 * one band per task; every task is joined before this returns (`par for ... waits for all of
 * them to finish`). Each row is written by exactly one worker into its own slot of one shared
 * output buffer, summed in the same order as the reference kernel, so the result is
 * bit-identical to `matVec` (parity within 1e-5, exact in practice). With no rows to compute
 * no task is submitted and an empty vector is the ok Result; more workers than rows is fine
 * (the band count is capped at `m.rows`).
 *
 * A bad shape or a `rowWrites` counter that is not one shared int32 per output row is an
 * `invalid` LockError Result; a failing submit or join is the pool's own LockError Result. A
 * task already handed out is joined before returning, so no task outlives the call.
 */
export function matVecParallel(
  m: Matrix,
  v: Vector,
  pool: Pool,
  options: MatVecOptions = {},
): Result<Vector, LockError> {
  const checked = checkMatVec(m, v, "matVecParallel");
  if (checked.tag === "err") return checked;
  const cp = checkPool(pool, "matVecParallel");
  if (cp.tag === "err") return cp;
  const rows = m.rows;
  const cols = m.cols;
  const rowWrites = options.rowWrites;
  if (rowWrites !== undefined) {
    if (!(rowWrites instanceof Int32Array) || rowWrites.length !== rows) {
      return lockError("invalid", `matVecParallel: rowWrites must be one int32 per output row (${rows}), got ${rowWrites.length}`);
    }
    if (!(rowWrites.buffer instanceof SharedArrayBuffer)) {
      return lockError("invalid", "matVecParallel: rowWrites must live in a SharedArrayBuffer so the workers share it");
    }
  }

  const out = new Float64Array(new SharedArrayBuffer(rows * 8));
  if (rows === 0) return ok({ length: 0, data: out });

  const sharedM = sharedCopy(m.data);
  const sharedV = sharedCopy(v.data);
  const workers = Math.max(1, Math.min(pool.size, rows));
  // One contiguous band per worker: the split depends only on `rows` and `pool.size`.
  const bandRows = Math.ceil(rows / workers);

  const jobs: { join(): Result<number, LockError> }[] = [];
  for (let rowStart = 0; rowStart < rows; rowStart += bandRows) {
    const rowEnd = Math.min(rows, rowStart + bandRows);
    const band: MatVecBand = {
      m: sharedM,
      v: sharedV,
      out,
      cols,
      rowStart,
      rowEnd,
      rowWrites: rowWrites ?? null,
    };
    const job = pool.submit(matVecRowBand, band);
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

  return ok({ length: rows, data: out });
}
