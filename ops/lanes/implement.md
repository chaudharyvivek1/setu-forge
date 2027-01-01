# Lane: implement

**Cron:** Setu Forge · implement — minute 2 of every 15-minute round
**Input status:** `briefed`, `in-progress`
**Output status:** `implemented`
**Writes:** the shared branch `ai/phase-4-5` (every phase 4-5 package commits here), `ops/ledger.json`, `ops/runs/round-<NNN>/implement.md`

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/ledger.py next --status briefed,in-progress --limit 2`
   Empty → say "implement: nothing to build" and stop.
2. For each package: read `ops/briefs/<wp-id>.md`. Work on the one shared branch — do NOT cut a
   branch per package:
   `git fetch origin && git checkout ai/phase-4-5 && git pull`
   `python3 tools/ledger.py set <wp-id> in-progress --branch ai/phase-4-5`
3. Delegate the code to an implementer sub-agent (`agents/roles/implementer.md`): the failing
   test first, then the smallest change that passes it. One package at a time; the platform's
   concurrent sub-agent cap is the limit.
4. `bash tools/verify.sh` must exit 0 on the branch.
5. Commit (`feat(<area>): <title>` + `WP: <wp-id>`) and **push the shared branch** —
   the verify, review and integrate lanes run in other sandboxes and read it from origin:
   `git push origin ai/phase-4-5`
6. `python3 tools/ledger.py set <wp-id> implemented --cycle <round>`
7. Write `ops/runs/round-<NNN>/implement.md`: package, branch, files changed, test name.

## Rules

- Never commit to `main` here. Never merge.
- Touch only the files the brief names. Scope growth → a note in the brief, not a bigger diff.
- If the gate is red and you cannot fix it in this run, leave the branch pushed, set the
  package back to `in-progress` with the failure in `--note`, and stop.
