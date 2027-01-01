# Review — round 018

- WP-4.2.3 — **BLOCK** — 1 blocker (read-at.ts:168 `closeSync(fd)` unguarded in `finally` — a failing close throws out of `readAt` and discards the Result) + 2 nits — ops/reviews/WP-4.2.3.md
- WP-4.2.4 — **SHIP** — 0 blockers (3 nits: path/index.ts:129–131 non-string part reported as `nul`; path/index.ts:145–147 `parent` does not clean; path/index.ts:164–165 `extension("..")` is `"."`) — ops/reviews/WP-4.2.4.md
- WP-4.3.1 — **SHIP** — 0 blockers (2 nits: cursor.ts:195–332 carries the 4.3.2/4.3.3 code in the same file; cursor.ts:185 unreachable `?? 0`) — ops/reviews/WP-4.3.1.md

All on the shared branch ai/phase-4-5 @ 89d011cf. Lane check: tsc build clean + `node --test dist/tests/stdlib/fs/read-at.test.js dist/tests/stdlib/fs/path-handling.test.js dist/tests/stdlib/io/byte-cursor.test.js` → 11/11 pass, 0 fail (4 / 3 / 4). No high-risk package in this batch (4.2.x, 4.3.1 are low risk), so no second pass.

## Round 018, second review pass (review lane, 13:25Z)

- WP-4.3.2 — **SHIP** — 0 blockers (4 nits: cursor.ts:203 "a 8-byte read" wording; cursor.ts:236 `readU64` bigint without a target guard; typed-reads.test.ts:81 no subarray/byteOffset case; cursor.ts:198 `lim <= view.byteLength` invariant implicit) — ops/reviews/WP-4.3.2.md

WP-4.2.4 and WP-4.3.1 were reviewed above (SHIP) but the ledger set never landed — the entries were
still `verified` at the start of this pass. Code unchanged since those reviews (path/index.ts and
cursor.ts last touched by 6398a96b, the reviews written after it); the cited lines were re-checked
against the current files and still match. Ledger set to `reviewed` for all three.

Lane check @ 8ddd021b: `npx tsc -p tsconfig.json` exit 0; `node --test dist/tests/stdlib/io/typed-reads.test.js dist/tests/stdlib/io/byte-cursor.test.js dist/tests/stdlib/fs/path-handling.test.js` → 10/10 pass, 0 fail. No high-risk package in this batch (4.3.2 is low risk), so no second pass.
