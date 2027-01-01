# Research — round 005

- WP-4.2.3 — picked pending; brief `ops/briefs/WP-4.2.3.md`; acceptance test `tests/stdlib/fs/read-at.test.ts` — "read_at: reads the last 16 bytes correctly" (a 1,024-byte temp file read at offset 1008 for 16 bytes returns the last 16 bytes; a missing path and an offset past the end are IoError Results, not throws).
- WP-4.2.4 — picked pending; brief `ops/briefs/WP-4.2.4.md`; acceptance test `tests/stdlib/fs/path-handling.test.ts` — "path handling: ten path cases pass" (ten join/normalize/parent/name/extension cases, `\` accepted and normalised, `a/./b/../c` → `a/c`).
- WP-4.3.1 — picked pending; brief `ops/briefs/WP-4.3.1.md`; acceptance test `tests/stdlib/io/byte-cursor.test.ts` — "byte cursor: position advances by one" (cursor over an 8-byte buffer: read_u8 returns the first byte, position is 1; a read at the limit is an IoError Result; the limit caps the buffer).

All three briefs already existed in seeded form; each was verified against ops/ROADMAP-PHASE-4-5.md and the plan pages docs/setu-plan/03-stdlib/fs.md, path.md and io.md, then tightened (spec quotes with doc paths, named test file and test name, diagnostics, out of scope, open questions). No plan page exists for any phase 4-5 package under docs/setu-plan/07-engineering/workpackages/ and the 320-code catalogue has no IO/path code — recorded as open questions, not answered here.
