# Lane: report

**Cron:** Setu Forge · report — minute 14 of every 15-minute round (the last lane)
**Reads:** `ops/state.json`, `ops/ledger.json`, `ops/runs/round-<NNN>/*.md`
**Writes:** `ops/runs/round-<NNN>.md`, `ops/state.json`, the Drive store

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/cycle.py round` → the round number NNN.
2. Compose `ops/runs/round-<NNN>.md` from the lane logs in `ops/runs/round-<NNN>/` and
   `python3 tools/ledger.py status`: what moved, what is blocked, the ledger counts, the
   gate result on `main` (`bash tools/verify.sh`). Under 30 lines. An idle round is one line:
   `idle — nothing moved`.
3. `python3 tools/cycle.py round-next` → bumps `round` and sets `last_round`.
4. Commit and push to `main`: `chore(ops): round <NNN> report`.
5. Mirror to the Drive folder in `ops/state.json` (`drive.*_folder_id`):
   - `state/latest.json` and `state/state-round-<NNN>.json`
   - `ledger/latest.json` and `ledger/ledger-round-<NNN>.json`
   - `reports/round-<NNN>.md`
   A Drive failure is noted in the report and does not block.
6. **Deadline check** — `python3 tools/cycle.py deadline` (exit 3 = over):
   - over → write `ops/runs/final-report.md`, set `state.status = "complete"`, set
     `finished_at`, commit, push, then pause **every** lane cron: the ids are in
     `ops/lanes.json` (`cron_id` per lane). Use the `cron` tool, `action: "pause"`.
   - not over → nothing to do.

## Rules

- This lane never touches code or the ledger statuses.
- If `state.status` is already `complete`, do nothing but report the final counts.
