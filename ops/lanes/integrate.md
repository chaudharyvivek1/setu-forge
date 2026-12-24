# Lane: integrate

**Cron:** Setu Forge · integrate — minute 11 of every 15-minute round
**Input status:** `reviewed`
**Output status:** `merged` (or `blocked` when the merge breaks `main`)
**Writes:** `main`, the ledger, `ops/runs/round-<NNN>/integrate.md`

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. First: is `main` green? `git checkout main && git pull && bash tools/verify.sh`.
   If it is red, the merge that broke it is the last commit on `main`:
   `git revert --no-edit HEAD && git push origin main`, record it in
   `ops/runs/round-<NNN>/integrate.md`, and mark the package `blocked`. Then continue.
2. `python3 tools/ledger.py next --status reviewed --limit 3`
   Empty → say "integrate: nothing to merge" and stop.
3. For each package, **one at a time** (verify `main` after each):
   ```bash
   git checkout main && git pull
   git merge --squash <branch>
   git commit -m "feat(<area>): <title>" -m "WP: <wp-id>" -m "Round: <NNN>"
   bash tools/verify.sh          # must exit 0 on main
   git push origin main
   python3 tools/ledger.py set <wp-id> merged --cycle <round>
   git push origin --delete <branch>
   ```
4. If `verify.sh` fails on `main` after the merge: `git revert --no-edit HEAD && git push origin main`,
   `python3 tools/ledger.py set <wp-id> blocked --note "broke main: <check>"`, keep the branch.
5. Write `ops/runs/round-<NNN>/integrate.md`: package, commit, gate result on main.

## Rules

- One package at a time. Never batch-merge two before the gate runs.
- Never force-push. Never merge a branch the reviewer blocked. Never delete a blocked branch.
- The ledger is updated in the same run as the merge.
