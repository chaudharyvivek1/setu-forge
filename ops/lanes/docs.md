# Lane: docs

**Cron:** Setu Forge · docs — minute 13 of every 15-minute round
**Input:** `merged` work packages whose changelog line is missing
**Writes:** `CHANGELOG.md`, `ops/ledger.json` (`--note "docs: ok"`), `ops/runs/round-<NNN>/docs.md`

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. Find the gap:
   ```bash
   python3 tools/ledger.py status
   grep -c "WP-" CHANGELOG.md          # compare with the merged count
   ```
   Every merged work package has one line in `CHANGELOG.md` under `## Unreleased`:
   `- WP-002: <title>`. A merged package without that line is this lane's work.
2. For each missing package: read its page, check the reference page it names was updated in
   the merge commit (`git log --stat -1 --grep "<wp-id>"`). Add the changelog line; if the doc
   page is missing, delegate to a documentarian sub-agent (`agents/roles/documentarian.md`).
3. `python3 tools/check_docs.py` must stay at 0 broken links.
4. Commit `CHANGELOG.md` (and any doc page) to `main` and push:
   `docs(changelog): WP-NNN`
5. Write `ops/runs/round-<NNN>/docs.md`: packages closed, changelog lines added.

## Rules

- The plan documents are the spec. A disagreement between code and spec is recorded in the
  round report — never fixed by editing the plan.
- Never touch `docs/setu-plan/**` here.
