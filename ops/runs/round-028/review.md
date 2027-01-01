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
