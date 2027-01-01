# integrate — round 034

Lane: integrate (`ops/lanes/integrate.md`). Scope: phases 4-5. Ledger of record: `ops/ledger.json`
on `ai/phase-4-5`.

Gate on `main` before merging (`3b330e09`): `bash tools/verify.sh` -> exit 0, VERIFY PASSED
(2539 tests, 2531 pass, 0 fail; determinism `2e0a728c…3b2e3c`). `main` is green.

`python3 tools/ledger.py next --status reviewed --limit 3` returned WP-5.3.1.

## WP-5.3.1 — Row split

- status: `reviewed` -> `merged` (cycle 34)
- commit: `50da93be` `feat(numeric): Row split` on `main` (squash merge of
  `ai/phase-4-5` @ `8fb16647`)
- gate result on `main`: `bash tools/verify.sh` -> exit 0, **VERIFY PASSED** (2539 tests,
  2531 pass, 0 fail; determinism `2e0a728c…3b2e3c`)

## Ledger repair — WP-5.1.4, WP-5.2.2, WP-5.2.3 (no merge commit)

These three moved to `reviewed` (SHIP) on `ai/phase-4-5` in round 035 while this run was in
flight. Their files are already on `main` at `50da93be` (they were on `ai/phase-4-5` @ `8fb16647`
and rode the WP-5.3.1 squash); `git diff main ai/phase-4-5 -- <package files>` is empty for each:

- **WP-5.1.4 — Backend emit** (`src/backend/{rust,cpp}/*`, `tests/backend/*`,
  `tests/fixtures/sync-threads/04-rendezvous.setu`): `reviewed` -> `merged` (cycle 34), no merge commit.
- **WP-5.2.2 — Work-stealing queue** (`src/stdlib/sync/deque.ts`, `tests/stdlib/sync/deque.test.ts`):
  `reviewed` -> `merged` (cycle 34), no merge commit.
- **WP-5.2.3 — Physical core default** (`src/stdlib/sync/cores.ts`, `tests/stdlib/sync/cores.test.ts`):
  `reviewed` -> `merged` (cycle 34), no merge commit.

The branch's only unmerged source change is the round-034 bug-fix for WP-5.2.4 (`pool.ts`,
`threads.ts`, `cli.ts`) plus the matmul scaling benchmark page — not this lane's input (not
`reviewed`); left on `ai/phase-4-5`.

## Gate result on main

`bash tools/verify.sh` on `main` @ `50da93be`: exit 0, **VERIFY PASSED**.
`ai/phase-4-5` not deleted; rebased on `main` and pushed with `--force-with-lease`.
