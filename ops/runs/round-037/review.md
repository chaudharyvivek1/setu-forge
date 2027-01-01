# review — round 037

Lane: review (`ops/lanes/review.md`). Branch: `ai/phase-4-5` @ cd89e98c. Reviewed the two
verified packages, each with a second reviewer pass (high-risk tier: `5.3 parallel matmul =
high`).

- **WP-5.3.3** — SHIP — 0 blockers (11 nits) → `reviewed`
- **WP-5.3.4** — BLOCK — 1 blocker (`tools/gen-scaling-benchmark.mjs:68-72` — the `--out` guard
  fails open when `--out` is the last argument: `resolve(args[outFlag+1] ?? "")` is the cwd and
  `""` does not start with `--`, so the generator writes the page and JSON into the current
  directory, leaves `docs/benchmark/` stale and exits 0) → `needs-fix`

Records: `ops/reviews/WP-5.3.3.md`, `ops/reviews/WP-5.3.4.md`.

## Re-application after a stale ledger write

The round-037 bug-fix commit `87a26d3a` (19:36Z) rewrote `ops/ledger.json` from a snapshot
taken before this review, so three entries regressed: WP-5.3.3 `reviewed` -> `verified`,
WP-5.3.4 `needs-fix` -> `verified`, and WP-5.4.1 `implemented` -> `briefed` (its round-036
implementation `bedaf8ed` and `ops/runs/round-036/implement.md` are intact).

This run (19:42Z, review lane) re-read the ledger: `next --status verified` returned WP-5.3.3
and WP-5.3.4 again. `git diff cd89e98c..HEAD -- src/stdlib/num/ tests/stdlib/num/
tools/gen-scaling-benchmark.mjs docs/benchmark/` is empty, so both packages are byte-identical
to the code this lane already reviewed — no new review was needed. The recorded verdicts were
re-applied: WP-5.3.3 -> `reviewed` (SHIP, 0 blockers), WP-5.3.4 -> `needs-fix` (BLOCK,
`tools/gen-scaling-benchmark.mjs:68-72`). WP-5.4.1 -> `implemented` was restored from
`fda92ed9`. Records unchanged: `ops/reviews/WP-5.3.3.md`, `ops/reviews/WP-5.3.4.md`.

## Re-review after the round-037 bug-fix round (20:01Z)

Branch `ai/phase-4-5` @ 0d5d977a. `python3 tools/ledger.py next --status verified --limit 3`
returned WP-5.2.1 and WP-5.2.4 again (round 037 verify, 0d5d977a); both files are the round-037
bug-fix content carried in 47961ca6, so this is a fresh review, each with a second reviewer pass
(high-risk tier: `5.2 thread pool = high`).

- **WP-5.2.1** — BLOCK — 1 blocker (`src/stdlib/sync/pool.ts:203` — `fail` reports the
  module-level `current` job, so a detached rejection from a finished task fails the next task on
  that worker and its value is lost; round-036 blocker closed) -> `needs-fix`
- **WP-5.2.4** — BLOCK — 2 blockers (`src/stdlib/sync/threads.ts:125` with `src/cli.ts:1146` —
  a flagless run records `defaultPoolSize()`, refused when it exceeds 8, leaving the previous
  `-t` count active; `src/cli.ts:381` — `runNode` always writes `SETU_THREAD_COUNT`, even with
  no flag; round-036 blocker closed) -> `needs-fix`

Records: `ops/reviews/WP-5.2.1.md`, `ops/reviews/WP-5.2.4.md`.
