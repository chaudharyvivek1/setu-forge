# review — round 023

Lane: review (`ops/lanes/review.md`). Branch `ai/phase-4-5` @ 59c5b748.

- WP-4.5.4 — **BLOCK** — 2 blockers (`tests/stdlib/memory/copy-count.test.ts:201` the zero-copy
  assertion is vacuous — `recordCopy` is only called from `src/stdlib/memory/arena.ts:142` and
  `src/stdlib/memory/allocator.ts:296`, neither on the forward path, so a copying `tensorView`
  still passes 2/2; `src/stdlib/memory/arena.ts:45` / `src/stdlib/memory/allocator.ts:61` still
  say "no global state" while `read` now mutates the process-wide copy counter) + 6 nits —
  ops/reviews/WP-4.5.4.md
- WP-5.1.1 — **BLOCK** — 1 blocker (`src/stdlib/sync/thread.ts:166–171` the `Worker` has no
  `'error'`/`'exit'` listener, so a worker that dies crashes the caller with an uncaught
  `'error'` event instead of returning a join-failed LockError — reproduced at head, exit 1)
  + 6 nits — ops/reviews/WP-5.1.1.md

Both packages are high risk (ROADMAP-PHASE-4-5.md:15, `4.5 = high`, `5.1 = high`) — second
reviewer pass done on each (independent reviewer sub-agents, same verdicts, same blockers).

Lane check: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/memory/copy-count.test.js dist/tests/stdlib/sync/thread.test.js` -> 4/4 pass,
0 fail.

Ledger: WP-4.5.4 needs-fix, WP-5.1.1 needs-fix.
