# Round 028 — review lane

- WP-5.1.1 — SHIP — 0 blockers (5 nits) → `reviewed`
- WP-5.1.4 — BLOCK — 2 blockers → `needs-fix`

Both at `ai/phase-4-5` @ d7fa210d, each with a second reviewer pass (high-risk tier,
`5.1 std.sync = high`). WP-5.1.1 is the re-review of the round-023 BLOCK: the Worker `error`/`exit`
listener blocker is fixed at `src/stdlib/sync/thread.ts:200-210`. WP-5.1.4's blockers:
`src/backend/cpp/runtime.ts:461` (capacity-0 channel send blocks forever, where Rust maps the same
form to a rendezvous channel) and `src/backend/rust/runtime.ts:1075` +
`src/backend/cpp/runtime.ts:120` (the concurrency shim is spliced only on the inline path, so a
std.sync module emitted with `runtime: "none"` calls helpers the exported runtime source lacks).

Second review pass of round 028 (verified set after the round-028 verify):

- WP-4.5.2 — SHIP — 0 blockers (6 nits) → `reviewed`
- WP-4.5.3 — BLOCK — 1 blocker → `needs-fix`
- WP-5.2.1 — BLOCK — 1 blocker → `needs-fix`

All three at `ai/phase-4-5` @ cc3fa765, each with a second reviewer pass (high-risk tier,
`4.5 buffer views and lifetimes = high`, `5.2 thread pool = high`). WP-4.5.2 is the re-review
of the round-027 BLOCK: the `isViewCall` receiver check is fixed at
`src/ownership/check.ts:1120–1122`. WP-4.5.3 is the re-review of the round-027 BLOCK: the
read-only gate is still bypassable — `src/typecheck/check.ts:1873` (a method value on the
parameter, `let f = w.leak; f()`, is accepted) and `src/typecheck/check.ts:1866–1875` (a lambda
capturing the parameter is walked as a read). WP-5.2.1's blocker:
`src/stdlib/sync/pool.ts:285–290` with `:380` — the worker `error`/`exit` listeners never raise
the job's done flag, so a dead worker costs `join()` the full 30 s timeout and reports a timeout.
