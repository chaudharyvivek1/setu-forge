# review — round 036

Lane: review (`ops/lanes/review.md`). Branch: `ai/phase-4-5` @ 1b8e811d. Reviewed the three
verified packages after their fix rounds, each with a second reviewer pass (high-risk tier:
`5.2 thread pool = high`, `5.3 parallel matmul = high`).

- **WP-5.2.1** — BLOCK — 1 blocker (`src/stdlib/sync/pool.ts:219` — a worker does not serialize
  promise-returning tasks; shared `current` job loses a value) → `needs-fix`
- **WP-5.2.4** — BLOCK — 1 blocker (`src/cli.ts:1143` with `:375-378` — `-t` count stays in the
  CLI process; the program runs in a child node process that never sees it) → `needs-fix`
- **WP-5.3.2** — SHIP — 0 blockers (8 nits) → `reviewed`

Prior blockers: WP-5.2.1's round-033 blocker (queued job behind a dead worker) is closed;
WP-5.2.4's four round-030 blockers are closed (Pool.new() reads `activeThreadCount()`, the test
asserts the pool's own size, wording says available CPU count).

Records: `ops/reviews/WP-5.2.1.md`, `ops/reviews/WP-5.2.4.md`, `ops/reviews/WP-5.3.2.md`.
