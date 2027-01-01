# implement — round 031

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.3.1
(Row split) and WP-5.3.2 (Chunk sizing). Both are in the high-risk tier (5.3, per the brief's
risk line and `ops/ROADMAP-PHASE-4-5.md`), so one package per run: WP-5.3.1 is this run's
package only; WP-5.3.2 and the rest are left for the next runs.

## WP-5.3.1 — Row split (numeric)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 31)
- commit: `4150adf2` on `ai/phase-4-5` (`feat(numeric): std.num row-split matmul` + `WP: WP-5.3.1`);
  the ledger and this report in the `chore(ledger)` commit that follows it.
- path chosen: `src/stdlib/num/` — the brief says no such directory exists on the branch and
  asks that the path be recorded here. It is new: `src/stdlib/num/matmul.ts` and
  `tests/stdlib/num/matmul.test.ts`.
- files changed:
  - `src/stdlib/num/matmul.ts` (new) — the f64 row-major matrix and the two kernels:
    `matrix(rows, cols, data?)` -> `Result<Matrix, LockError>` (a copy into a fresh
    Float64Array; a dimension that is not a non-negative integer or a data length that is not
    `rows * cols` is an `invalid` LockError Result); `matmul(a, b)` -> the single-threaded
    reference kernel; `matmulRowSplit(a, b, pool, options?)` -> the same product with the
    output rows divided into `min(pool.size, rows)` contiguous bands, one band per task through
    `Pool.submit` (WP-5.2.1), every task joined before it returns, writing into one shared
    output buffer over a SharedArrayBuffer; `multiplyRowBand` is the task body (self-contained,
    as `Pool.submit` sends a task as its own source). The inner dimension is summed in the same
    increasing order as the reference kernel, so the product is bit-identical to single-thread,
    not merely within a tolerance. A band writes only its own rows (LANG-084's distinct-index
    rule, E6021); the optional `rowWrites` Int32Array (one shared int32 per output row) has its
    slot incremented with `Atomics.add` by the one worker that wrote the row. A failing submit
    or join is the pool's own LockError Result and the tasks already handed out are joined
    before returning, so no task outlives the call; a 0-row product submits nothing.
  - `tests/stdlib/num/matmul.test.ts` (new) — the acceptance test, 4 cases (metric Cases 4):
    1. "row split: same output as single-thread" — a 4x3 by 3x3 of small ints, parallel ==
       single-thread == hand-computed reference element for element; a mismatched shape is an
       `invalid` LockError Result (`code` ELOCK), never a throw;
    2. "row split: floats match the single-threaded kernel" — a 4x5 by 5x4 of f64 is
       bit-identical (`Object.is`) to the reference kernel, plus a hand-computed element;
    3. "row split: every output row is written exactly once (E6021)" — a 7x3 by 3x2 product
       with a shared `rowWrites` counter: count 1 for every output row, 7 in total; a counter
       that is not one int32 per output row is an err Result;
    4. "row split: a 1-row matrix works and the result is identical run to run" — a 1x3 by 3x2
       matches the hand reference [20, 56], a second run is identical, and pools of 1 and of 4
       both equal the single-threaded bytes.
  - `CHANGELOG.md` — one line for the package, at the top of Unreleased.
- failing before / passing after:
  `npx tsc -p tsconfig.json && node --test dist/tests/stdlib/num/matmul.test.js` — before:
  `ERR_MODULE_NOT_FOUND dist/src/stdlib/num/matmul.js` (TS2307 on the import); after: 4 tests,
  4 pass, 0 fail.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (typecheck, build, node --test 2528 tests
  0 fail including the 4 new ones, all doc/catalogue checks, byte-identical rebuild).
- open questions left as the brief recorded them (no plan page for this package): the module
  path is `std.num` per the brief's Files-to-touch line; element type is f64 row-major; "same
  output as single-thread" is read as bit-identical; the worker count is `pool.size` (the
  caller's pool — the WP-5.2.4 `-t` flag is not read here); chunk sizing (WP-5.3.2) is left
  out, the band size is `ceil(rows / min(pool.size, rows))` for now.
