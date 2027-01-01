# review — round 021

Lane: review (`ops/lanes/review.md`). Branch `ai/phase-4-5` @ 4d69871f.

- WP-4.4.2 — **SHIP** — 0 blockers (3 nits) — ops/reviews/WP-4.4.2.md
- WP-4.4.3 — **BLOCK** — 1 blocker (gguf.ts:294 `skipMetadataValue` recurses on nested `GGUF_TYPE_ARRAY` metadata with no depth bound — a malformed file throws `RangeError: Maximum call stack size exceeded` out of `parseTensorTable`; reproduced at depth 20 000) + 6 nits — ops/reviews/WP-4.4.3.md
- WP-4.4.4 — **SHIP** — 0 blockers (4 nits) — ops/reviews/WP-4.4.4.md

All three are high risk (ROADMAP-PHASE-4-5.md:15, `4.4 mmap + GGUF reader = high`) — second
reviewer pass done on each (independent sub-agents, same verdicts; the second pass reproduced
the WP-4.4.3 stack-overflow at depth 8 365).

Lane check: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/io/gguf-header.test.js dist/tests/stdlib/io/tensor-table.test.js
dist/tests/stdlib/io/tensor-view.test.js` -> 12/12 pass, 0 fail; 20 000 fuzzed buffers through
`parseHeader`/`parseTensorTable` threw nothing except the nested-array fixture (the blocker).

Ledger: WP-4.4.2 reviewed, WP-4.4.4 reviewed, WP-4.4.3 needs-fix.
