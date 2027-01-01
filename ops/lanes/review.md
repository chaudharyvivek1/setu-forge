# Lane: review

**Cron:** Setu Forge · review — minute 7 of every 15-minute round
**Input status:** `verified`
**Output status:** `reviewed` or `needs-fix`
**Writes:** `ops/reviews/<wp-id>.md`, `ops/ledger.json`, `ops/runs/round-<NNN>/review.md`

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/ledger.py next --status verified --limit 3`
   Empty → say "review: nothing to review" and stop.
2. For each package, read `git diff main...<branch>` and the brief
   (`ops/briefs/<wp-id>.md`), then delegate to a reviewer sub-agent
   (`agents/roles/reviewer.md`): SHIP or BLOCK, every finding with a `file:line`.
3. Write `ops/reviews/<wp-id>.md`: verdict, findings, scope check, the verifier block quoted.
4. Verdict:
   - SHIP → `python3 tools/ledger.py set <wp-id> reviewed --note "review: SHIP"`
   - BLOCK → `python3 tools/ledger.py set <wp-id> needs-fix --note "review: <finding at file:line>"`
5. Commit `ops/reviews/` + `ops/ledger.json` to `main` and push.
6. Write `ops/runs/round-<NNN>/review.md`: one line per package — verdict and blocker count.

## Rules

- One blocker is enough for BLOCK. Nits never block.
- Cite the line. "Somewhere in the lexer" is not a finding.
- You review; you do not fix. No commit to the branch.
