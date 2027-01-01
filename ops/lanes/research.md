# Lane: research

**Cron:** Setu Forge · research — minute 0 of every 15-minute round
**Input status:** `pending`
**Output status:** `briefed`
**Writes:** `ops/briefs/<wp-id>.md`, `ops/ledger.json`, `ops/runs/round-<NNN>/research.md`

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/ledger.py next --status pending --limit 3`
   Empty → say "research: nothing pending" and stop.
2. For each package: read its page (`docs/setu-plan/07-engineering/workpackages/WP-NNN.md`)
   and the 2–4 spec pages it names. Write `ops/briefs/<wp-id>.md` using the template in
   `agents/roles/researcher.md` (goal, spec quotes, files to touch, acceptance test,
   diagnostics, out of scope, open questions).
3. `python3 tools/ledger.py set <wp-id> briefed --note "brief written"`
4. Commit and push to `main`:
   `git add ops/briefs ops/ledger.json && git commit -m "chore(ledger): brief WP-NNN" && git push origin main`
5. Write `ops/runs/round-<NNN>/research.md` (NNN from `python3 tools/cycle.py round`):
   one line per package — picked, brief path, the acceptance test it names.

## Rules

- A brief is at most 60 lines. Quote the plan; never invent a spec.
- If a package is bigger than one cycle of work, say so in its open questions.
- No code here. No plan document is edited.
