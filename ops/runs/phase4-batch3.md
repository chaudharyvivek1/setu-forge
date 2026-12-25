# Phase 4 — batch 3

**When:** 2026-12-25. **Gate:** 1553 tests (6 skipped), VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-080 | `src/runtime/trace.ts` — span model + trace sink, JSON round-trip | runtime/trace |
| WP-081 | `src/runtime/policy.ts` — allowed tools/models/paths, caps, default-deny | runtime/policy |
| WP-082 | `src/runtime/memory-store.ts` — memory store + replay log, tamper check | runtime/memory-store |
| WP-083 | `src/runtime/trace-rewrite.ts` — target stack → Setu frames via source map | runtime/trace-rewrite |
| WP-084 | `src/replay/harness.ts` — recorded answers, replay, first divergence | replay/harness |
| WP-085 | `src/benchmark/agent-task.ts` — 40-turn task: setu 3,719 tokens vs baseline 17,382 | benchmark/agent-task |

## Ledger

- merged 116 / 150; phase 4 = 18/28.
