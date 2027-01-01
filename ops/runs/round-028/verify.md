# verify — round 028

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ d7fa210d. Gate:
`bash tools/verify.sh` -> exit 0, VERIFY PASSED, 20 of 20 checks ok, 2508 tests / 2500 pass /
0 fail / 8 skipped, byte-identical rebuild bd598a63…32d7c0af0.

- **WP-4.5.2** (fix round 2) — `verified`. Gate green; `tests/ownership/view-borrow.test.ts` red
  at base 6e8f44ab (7d9e8d7e^) (`node --test` exit 1, `# tests 3 / # pass 2 / # fail 1`, first
  failure `not ok 3 - borrow rules: only std.memory.bufferView is the view constructor` —
  deepStrictEqual `['E6002']` vs `[]`) and green at head d7fa210d (`# tests 3 / # pass 3 /
  # fail 0`); `node dist/src/main.js --version` -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-4.5.2.md`.

- **WP-4.5.3** (fix round 2) — `verified`. Gate green; `tests/stdlib/memory/kernel-view.test.ts`
  red at base 46d94ba7 (738feb29^) (`node --test` exit 1, `# tests 3 / # pass 2 / # fail 1`, first
  failure `not ok 3 - kernel-view: a callee that lets the borrow escape is E4004` —
  deepStrictEqual `[]` vs `['E4004: Found \`buffer_view[float]\`, expected \`buffer[float]\`.']`)
  and green at head d7fa210d (`# tests 3 / # pass 3 / # fail 0`); `node dist/src/main.js
  --version` -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-4.5.3.md`.

- **WP-5.2.1** (round 028) — `verified`. Gate green; `tests/stdlib/sync/pool.test.ts` red at base
  02c1ef17 (7b014580^) (`npx tsc -p tsconfig.json --noEmit` exit 2, `tests/stdlib/sync/pool.test.ts(36,22):
  error TS2307: Cannot find module '../../../src/stdlib/sync/pool.js'` plus TS18046 follow-ons; no
  pool module at the base) and green at head d7fa210d (`# tests 4 / # pass 4 / # fail 0`, the
  acceptance test "pool: tasks run and complete" among them); `node dist/src/main.js --version`
  -> `setuc 0.0.4`. First failure: none.

Records: `ops/verifies/WP-5.2.1.md`.

Notes:
- The branch was force-updated twice while this pass was in flight (d28f7e81 -> d7fa210d); the
  gate was run on the final head d7fa210d, and the before/after worktrees were cut from that
  head's history.
- The sandbox dropped every command over ~30s, so the gate was run detached and read from its
  log; the log carries 20 `ok:` lines, no `GATE FAILED` line and `VERIFY PASSED`.
- `python3 tools/ledger.py next --status implemented --limit 5` now returns `[]`.
