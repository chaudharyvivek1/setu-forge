# review — round 030

Lane: review (`ops/lanes/review.md`). Branch: `ai/phase-4-5` @ 26f3459c. Reviewed 2a165072
(WP-5.2.4), with a second reviewer pass (high-risk tier, `5.2 thread pool = high`).

- **WP-5.2.4** — BLOCK — 4 blockers (4 nits) → `needs-fix`

Blockers: `src/stdlib/sync/threads.ts:126-128` with `src/cli.ts:1143` and
`src/stdlib/sync/pool.ts:236` (the flag is parsed and stored in a module-local variable that no
code in `src/` reads; `Pool.new()` still defaults to `defaultPoolSize()`, so `-t N` changes no
behaviour — the brief's acceptance line "hands N to the pool" is unmet);
`tests/cli/thread-flag.test.ts:57` (the "reaches the pool" assertion reads only that variable and
cannot fail while the claim is false); `src/cli.ts:211-213` with `CHANGELOG.md:7` and
`src/stdlib/sync/threads.ts:33-40` (help and CHANGELOG promise "sets the pool size", untrue at
this commit); `src/cli.ts:212-213` with `threads.ts:31,106,125,130` and
`tests/cli/thread-flag.test.ts:74` ("physical core count" — `defaultPoolSize()` returns
`os.availableParallelism()`, a logical count; the WP-5.2.3 mislabel repeated in user-facing
help). Record: `ops/reviews/WP-5.2.4.md`.
