# Lane: implement

**Cron:** Setu Forge · implement — minute 2 of every 15-minute round
**Input status:** `briefed`, `in-progress`
**Output status:** `implemented`
**Writes:** the branch `round/<NNN>/<wp-id>-<slug>`, `ops/ledger.json`, `ops/runs/round-<NNN>/implement.md`

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/ledger.py next --status briefed,in-progress --limit 2`
   Empty → say "implement: nothing to build" and stop.
2. For each package: read `ops/briefs/<wp-id>.md`. Branch from `main`:
   `git checkout -b round/<NNN>/<wp-id>-<slug>` (NNN from `python3 tools/cycle.py round`).
   `python3 tools/ledger.py set <wp-id> in-progress --branch <branch>`
3. Delegate the code to an implementer sub-agent (`agents/roles/implementer.md`): the failing
   test first, then the smallest change that passes it. One package at a time; the platform's
   concurrent sub-agent cap is the limit.
4. `bash tools/verify.sh` must exit 0 on the branch.
5. Commit (`feat(<area>): <title>` + `WP: <wp-id>`) and **push the branch** —
   the verify, review and integrate lanes run in other sandboxes and read it from origin:
   `git push -u origin round/<NNN>/<wp-id>-<slug>`
6. `python3 tools/ledger.py set <wp-id> implemented --cycle <round>`
7. Write `ops/runs/round-<NNN>/implement.md`: package, branch, files changed, test name.

## Rules

- Never commit to `main` here. Never merge.
- Touch only the files the brief names. Scope growth → a note in the brief, not a bigger diff.
- If the gate is red and you cannot fix it in this run, leave the branch pushed, set the
  package back to `in-progress` with the failure in `--note`, and stop.
