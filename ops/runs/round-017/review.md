# Review — round 017

- WP-4.1.1 — **SHIP** — 0 blockers (2 nits: allocator.ts:305 stale view after growth; allocator.ts:352/:217 untested coalesce/split) — ops/reviews/WP-4.1.1.md
- WP-4.1.2 — **SHIP** — 0 blockers (1 nit: arena.ts:150 view aliases across reset) — ops/reviews/WP-4.1.2.md
- WP-4.1.3 — **SHIP** — 0 blockers (1 nit: aligned.test.ts:82 pad-splitting branch at allocator.ts:244 untested) — ops/reviews/WP-4.1.3.md

All on the shared branch ai/phase-4-5 @ a8ca57bb. Lane check: tsc build + node --test dist/tests/stdlib/memory/ → 17/17 pass; randomized allocator/arena invariant run found no blocker.

## Review lane — second pass, round 017 (head bb4496ab)

- WP-4.1.4 — **SHIP** — 0 blockers (3 nits: allocator.ts:85 header over-promises "naming the live blocks"; allocator.ts:396 throws rather than returns Result; leak.test.ts:48 leak path asserted inside assert.throws) — ops/reviews/WP-4.1.4.md
- WP-4.2.1 — **SHIP** — 0 blockers (3 nits: file.ts:145 `isClosed` set before closeSync; file.ts:34 IoError has no fix hint; file.ts:82 extra `closed` field) — ops/reviews/WP-4.2.1.md
- WP-4.2.2 — **SHIP** — 0 blockers (4 nits: stat.ts:117 unreachable `symlink` kind; stat.ts:126 undocumented `statSync` alias; stat.test.ts:89 title overstates the check; stat.ts:122 mtime is a float) — ops/reviews/WP-4.2.2.md

All on the shared branch ai/phase-4-5 @ bb4496ab. Lane check: tsc build clean + node --test dist/tests/stdlib/memory/leak.test.js dist/tests/stdlib/fs/file-handle.test.js dist/tests/stdlib/fs/stat.test.js → 11/11 pass, 0 fail.
