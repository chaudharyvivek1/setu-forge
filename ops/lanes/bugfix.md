# Lane: bug-fix

**Cron:** Setu Forge · bug-fix — minute 9 of every 15-minute round
**Input status:** `needs-fix`
**Output status:** `implemented` (fix pushed, back to verify) or `blocked`
**Writes:** the branch, `ops/ledger.json`, `ops/runs/round-<NNN>/bugfix.md`

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/ledger.py next --status needs-fix --limit 3`
   Empty → say "bug-fix: nothing to fix" and stop.
2. For each package: `git fetch origin && git checkout <branch>`, read
   `ops/verifies/<wp-id>.md` and `ops/reviews/<wp-id>.md` — the findings are there.
3. Delegate to a bug-fixer sub-agent (`agents/roles/bugfixer.md`): one finding, one change,
   the smallest fix. Then `bash tools/verify.sh` must exit 0 again.
4. Commit and push the branch, then:
   `python3 tools/ledger.py set <wp-id> implemented --note "fix round <n>: <what changed>"`
5. **Three rounds maximum.** The round count is in the ledger note (`fix round N`). After the
   third, the package is `blocked` — keep the branch, stop touching it:
   `python3 tools/ledger.py set <wp-id> blocked --note "<the surviving finding>"`.
6. Write `ops/runs/round-<NNN>/bugfix.md`: package, finding, fix, verdict.

## Rules

- One finding, one change. No refactoring while you are there.
- Never weaken a test or edit a plan document to make a check pass.
- If a fix makes a previously green test red, revert the fix and report it.
