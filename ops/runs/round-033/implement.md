# implement — round 033

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.3.3
(Parallel reduction) and WP-5.3.4 (Benchmark page). WP-5.3.3 is in the high-risk tier (5.3, per
the brief's risk line and `ops/ROADMAP-PHASE-4-5.md`), so one package per run: WP-5.3.3 is this
run's package only; WP-5.3.4 and the rest are left for the next runs.

## WP-5.3.3 — Parallel reduction (numeric)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 33)
- commit: `760850c9` on `ai/phase-4-5` (`feat(numeric): std.num parallel reduction` + `WP: WP-5.3.3`);
  the ledger and this report in the `chore(ledger)` commit that follows it.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (typecheck, build, node --test, docs and
  catalogue checks, determinism).
- path note: the brief says no `src/stdlib/num/` directory exists on `ai/phase-4-5`; it does now —
  `matmul.ts` from WP-5.3.1 (round 031) and `chunk.ts` from WP-5.3.2 (round 032).
  `reduce.ts` and `reduce.test.ts` were added beside them.
- files changed:
  - `src/stdlib/num/reduce.ts` (new) — the parallel reduction:
    - `vector(length, data?)` -> `Result<Vector, LockError>` — an f64 vector `{ length, data }`;
      a negative/fractional length or a data length that is not `length` is `invalid`;
    - `dot(a, b)` -> `Result<number, LockError>` — the single-threaded reference dot product
      (sum in increasing index order); the body is `dotBand`;
    - `dotParallel(a, b, pool)` -> `Result<number, LockError>` — the elements go into
      `min(pool.size, length)` contiguous bands, one task per band submitted to the WP-5.2.1
      pool (`dotBand` returns the partial), every task joined, then the partials summed in band
      order — no shared accumulator (E6021), and the split/summation order depend only on
      `length` and `pool.size`, so the same input twice gives the same result; an empty vector
      is 0 with no task submitted;
    - `matVec(m, v)` -> `Result<Vector, LockError>` — the single-threaded reference
      `out[i] = dot(row i of m, v)`, the body is `matVecRowBand`;
    - `matVecParallel(m, v, pool, options?)` -> `Result<Vector, LockError>` — the output rows
      go into `min(pool.size, m.rows)` contiguous bands, one task per band, each task writing
      only its own rows of one shared output buffer (the E6021 distinct-index rule; the
      optional shared `rowWrites` counter reads 1 per row), summed in the same increasing
      order as the reference so it is bit-identical to `matVec`; 0 rows submits nothing; more
      workers than rows is capped at `m.rows`;
    - parity: parallel and single-threaded agree within 1e-5 at 1, 2 and 4 workers (small ints
      exact; the dot product's float sum differs only in the last bits by grouping);
    - every function returns a Result, never a throw: a bad vector, mismatched lengths, a
      vector whose length is not `m.cols`, a bad `rowWrites` counter or a non-pool is an
      `invalid` LockError Result (`{ kind: "invalid", code: "ELOCK", message }`); a failing
      submit/join is the pool's own LockError Result, and tasks already handed out are joined
      before returning.
    - `src/stdlib/num/matmul.ts` was NOT edited — not in the brief's files to touch.
  - `tests/stdlib/num/reduce.test.ts` (new) — the acceptance test, 4 cases:
    1. "parallel reduction: parity within 1e-5" — the acceptance test: small ints exact for
       the dot product (120) and the matrix x vector (hand-computed 6-element result), then
       floats within 1e-5 of the single-threaded kernel, at 1, 2 and 4 workers;
    2. "parallel reduction: the same input twice gives the same result" — determinism at 1, 2
       and 4 workers;
    3. "parallel reduction: empty and 1-element vectors, more workers than rows" — 0-element
       and 1-element vectors, a 0-row and a 3x0 matrix, 2 rows over a pool of 4, 3 elements
       over a pool of 4;
    4. "parallel reduction: a bad argument is an invalid LockError Result, never a throw" —
       mismatched vector lengths, a 2-element vector for a 2x3 matrix, negative length, wrong
       data length.
  - `CHANGELOG.md` — one line under Unreleased.
- failing test first: the test file was written and run before `reduce.ts` existed — the
  typecheck/build failed on the missing module (`../../../src/stdlib/num/reduce.js`), the test
  failed; after `reduce.ts` was added, 4/4 pass.
- reading recorded (brief §7, open): "vector-matrix" is taken as the matrix x vector reduction
  `out[i] = dot(row i of m, v)` (one dot product per output row, rows split across the pool);
  the plan page names no API or element type, so the f64 `Vector` and the Result-returning API
  above are this package's choice. Whether a fixed reduction order is required across worker
  counts (WP-5.5.x determinism) is left open — same worker count is deterministic, different
  worker counts differ only in the last bits (within 1e-5).

## Notes for the next lane

- WP-5.3.4 (Benchmark page) is next in the 5.3 tier — the last of the high-risk 5.3 packages.
- Still open in the brief's §7: whether `dotParallel` should take the WP-5.2.3 core default
  when no pool is given, and whether backends with "| threads | no |" get a serial fallback.
  Nothing in the brief's files-to-touch covered those, so they were left alone.
