# The Setu Forge cycle — eight lanes

The scheduled work is split into **lanes**. Each lane is its own scheduled task, fires at its
own minute of a 15-minute round, and owns one stage of the pipeline. A lane does one thing
and writes one status change to the ledger; the next lane picks it up.

```
   pending ──research──▶ briefed ──implement──▶ implemented ──verify──▶ verified
                                                                           │
                                                                        review
                                                                           ▼
                     merged ◀──integrate── reviewed ◀───────────────────────┘
                        │                      ▲
                     docs lane            needs-fix ──bug-fix──▶ implemented
```

| Lane | Minute | Cron name | Reads status | Writes status | Runbook |
|---:|---|---|---|---|---|
| research | 0 | Setu Forge · research | `pending` | `briefed` | `ops/lanes/research.md` |
| implement | 2 | Setu Forge · implement | `briefed`, `in-progress` | `implemented` | `ops/lanes/implement.md` |
| verify | 5 | Setu Forge · verify | `implemented` | `verified` / `needs-fix` | `ops/lanes/verify.md` |
| review | 7 | Setu Forge · review | `verified` | `reviewed` / `needs-fix` | `ops/lanes/review.md` |
| bug-fix | 9 | Setu Forge · bug-fix | `needs-fix` | `implemented` / `blocked` | `ops/lanes/bugfix.md` |
| integrate | 11 | Setu Forge · integrate | `reviewed` | `merged` / `blocked` | `ops/lanes/integrate.md` |
| docs | 13 | Setu Forge · docs | `merged` (no changelog line) | — | `ops/lanes/docs.md` |
| report | 14 | Setu Forge · report | — | bumps the round | `ops/lanes/report.md` |

Every lane fires **every 15 minutes** (`<offset>-59/15 * * * *`). The cron ids and the exact
expressions are in `ops/lanes.json`. A round is one pass through all eight lanes.

## The rules that hold for every lane

- **`main` is always green.** Nothing merges unless `bash tools/verify.sh` exits 0 on the
  branch *and* after the merge on `main`. A red `main` is reverted first, then explained.
- **One work package, one branch**: `round/<NNN>/<wp-id>-<slug>`, pushed to origin so the
  next lane can read it. `<NNN>` = `python3 tools/cycle.py round`.
- **The ledger is the handoff.** `ops/ledger.json` status is how a lane tells the next lane
  what happened: `python3 tools/ledger.py set <wp-id> <status> --note "..."`.
- **A lane with no work says so and stops.** Never invent work to look busy.
- **No lane edits the plan** (`docs/setu-plan/**`). The plan is the spec.
- **Sub-agents do not push or merge.** They return files; the lane commits.
- **Every commit is authored as the owner** in `ops/owner.json`: Vivek Chaudhary
  <vivekchaudhary.b@gmail.com>. Run `bash tools/git-identity.sh` once per clone (it sets
  `user.name`/`user.email` and installs the pre-commit guard, which blocks any other
  identity). Never set a lane-specific identity such as `setu-forge research <...>`.
- **A run must fit in its 2-minute slot.** Leave the branch pushed, set the status you got to,
  and stop — the next round continues from there.
- **Deadline**: `ops/state.json` has `deadline` (UTC). `python3 tools/cycle.py deadline`
  exits 3 when the window is over. Then every lane stops; the report lane writes the final
  report and pauses all eight crons. If a lane sees `state.status == "complete"`, it does
  nothing.

## Boot (every lane run)

```bash
git clone https://github.com/chaudharyvivek1/setu-forge.git /scratch/work/setu-forge
cd /scratch/work/setu-forge
bash tools/git-identity.sh               # commits are authored as the owner — run this first
cat ops/state.json                       # status, deadline, round
cat ops/lanes.json                       # this lane's schedule and cron id
python3 tools/ledger.py status
```

Then open your lane's runbook (`ops/lanes/<lane>.md`) and do exactly what it says. Read
`AGENTS.md` first if this is your first run in the repo.

## Recording

- Lane logs: `ops/runs/round-<NNN>/<lane>.md` (three lines is enough).
- Round report: `ops/runs/round-<NNN>.md`, written by the report lane.
- The Drive store "Setu Forge — External Store" (folder ids in `ops/state.json`): `state/`,
  `ledger/`, `reports/`, `plan-docs/`. The report lane mirrors `latest.json` and one file per
  round. Drive is the mirror; the repo is the source of truth.
