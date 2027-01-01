# implement — round 032

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-5.3.2
(Chunk sizing) and WP-5.3.3 (Parallel reduction). Both are in the high-risk tier (5.3, per the
brief's risk line and `ops/ROADMAP-PHASE-4-5.md`), so one package per run: WP-5.3.2 is this
run's package only; WP-5.3.3 and the rest are left for the next runs.

## WP-5.3.2 — Chunk sizing (numeric)

- status: `briefed` -> `in-progress` -> `implemented` (cycle 32)
- commit: `347b477f` on `ai/phase-4-5` (`feat(numeric): std.num chunk sizing` + `WP: WP-5.3.2`);
  the ledger and this report in the `chore(ledger)` commit that follows it.
- gate: `bash tools/verify.sh` exit 0 — VERIFY PASSED (typecheck, build, node --test, docs and
  catalogue checks, determinism).
- path note: the brief says no `src/stdlib/num/` directory exists on `ai/phase-4-5`; it does now —
  `src/stdlib/num/matmul.ts` from WP-5.3.1 (round 031) and `tests/stdlib/num/matmul.test.ts`.
  `chunk.ts` and `chunk.test.ts` were added beside them.
- files changed:
  - `src/stdlib/num/chunk.ts` (new) — the chunk-size rule:
    - `chunkSize(rows, workers)` -> `Result<number, LockError>` — rows in the largest chunk,
      `ceil(rows / min(workers, rows))`; 0 rows is 0 (no chunks at all); never 0 for a positive
      row count;
    - `chunkRows(rows, workers)` -> `Result<Chunk[], LockError>` — `min(workers, rows)`
      contiguous half-open bands `{ start, end }` covering `[0, rows)`: `floor(rows / n)` rows
      each, the first `rows % n` bands one row longer, so every worker gets at least one row,
      per-worker counts differ by at most one, no band is empty and there are never more chunks
      than rows. 512 rows over 4 workers is four bands of 128; over 8 workers, eight of 64;
      3 rows over 8 workers is three bands of 1; 0 rows is `[]`.
    - A zero or non-integer `workers`, or a negative or fractional `rows`, is an `invalid`
      LockError Result (`{ kind: "invalid", code: "ELOCK", message }`), never a throw
      (sync.md: "Every function that can fail returns Result, never a panic").
    - `src/stdlib/num/matmul.ts` was NOT edited — it is not in the brief's files to touch, and
      its `matmulRowSplit` band split stays as WP-5.3.1 wrote it (wiring chunk.ts into the
      kernel is left for the review lane to call if it wants it).
  - `tests/stdlib/num/chunk.test.ts` (new) — the acceptance test, 4 cases:
    1. "chunk sizing: no worker starves on a 512-row matmul" — the acceptance test: 512 rows
       over 4 workers and over 8 workers gives every worker at least one row, per-worker counts
       differ by at most one, `chunkSize` is 128 and 64, and the bands are contiguous and cover
       every row;
    2. "chunk sizing: fewer rows than workers is one row per chunk, never empty" — 3 rows over
       8 workers is three chunks of 1, `chunkSize` 1;
    3. "chunk sizing: 0 rows yields no chunks and a computed chunk is never 0" — `[]` for 0
       rows, and a sweep of 1..40 rows over 1..64 workers: size >= 1, chunk count =
       `min(workers, rows)`, no empty chunk, the last band ends at `rows`;
    4. "chunk sizing: a bad argument is an invalid LockError Result, never a throw" — workers 0,
       negative rows, negative workers, fractional rows, fractional workers, NaN rows.
  - `CHANGELOG.md` — one line under Unreleased.
- failing test first: the test file was written and run before `chunk.ts` existed — the build
  failed on the missing module (`../../../src/stdlib/num/chunk.js`), the test failed; after
  `chunk.ts` was added, 4/4 pass.

## Notes for the next lane

- WP-5.3.3 (Parallel reduction) is next in the 5.3 tier, one package per run.
- Still open in the brief's §7 (not answered by this run): whether chunk sizing should be wired
  into `matmulRowSplit` (WP-5.3.1), and whether the WP-5.2.2 work-stealing deque takes chunks
  itself. Nothing in the brief's files-to-touch covered matmul.ts, so it was left alone.
