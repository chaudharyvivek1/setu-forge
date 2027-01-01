# Research — round 004

- WP-4.1.4 — picked pending; brief `ops/briefs/WP-4.1.4.md`; acceptance test `tests/stdlib/memory/leak.test.ts` — "leak check: zero live allocations at test end" (1,000 buffers allocated and freed; liveAllocations() reads 0; a body that frees all but one fails reporting 1 live).
- WP-4.2.1 — picked pending; brief `ops/briefs/WP-4.2.1.md`; acceptance test `tests/stdlib/fs/file-handle.test.ts` — "file handle: a file opens and closes" (open returns a handle, close succeeds, a second close is refused, a missing path is an IoError Result not a throw).
- WP-4.2.2 — picked pending; brief `ops/briefs/WP-4.2.2.md`; acceptance test `tests/stdlib/fs/stat.test.ts` — "stat: size matches the file" (1,024-byte file stats to 1,024; dir vs file kind; missing path is an IoError Result).

All three briefs already existed in seeded form; each was verified against ops/ROADMAP-PHASE-4-5.md and the plan pages docs/setu-plan/03-stdlib/fs.md, io.md and memory.md, then tightened (spec quotes with doc paths, named test file and test name, diagnostics, out of scope, open questions). No plan page exists for any phase 4-5 package under docs/setu-plan/07-engineering/workpackages/, and no E-code covers memory or IO — recorded as open questions, not answered here.
