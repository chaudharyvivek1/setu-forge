# Setu Forge

The Setu language and the `setuc` compiler — from the master plan:

> One source. Eighteen targets. No silent mistakes.
> A compiler, a standard library, a runtime for agent code, and a documentation set of
> 2,210 linked pages.

## What is in this repository

| Path | What it is |
|---|---|
| [`docs/setu-plan/`](docs/setu-plan/INDEX.md) | the plan: 2,210 linked pages — language, compiler, stdlib, backends, agents, verification, engineering, testing, process, research, long-task reliability |
| [`docs/Setu_Master_Plan.pdf`](docs/Setu_Master_Plan.pdf) | the 25-page master plan (v0.2, 24 December 2026) |
| [`agents/`](agents/README.md) | the fleet registry (1,017 sub-agents, generated from the plan) and the 7 cycle roles |
| [`ops/CYCLE.md`](ops/CYCLE.md) | the eight scheduled lanes and the pipeline they form |
| [`ops/lanes.json`](ops/lanes.json) | one scheduled task per lane: schedule, cron id, runbook |
| [`ops/lanes/`](ops/lanes/) | the runbook of each lane |
| [`ops/ledger.json`](ops/ledger.json) | one entry per work package (150): status, branch, round |
| [`ops/targets.json`](ops/targets.json) | the numbers the plan is measured against |
| [`ops/runs/`](ops/runs/) | one report per round |
| [`src/`](src/) | the `setuc` compiler (TypeScript, Node 20) |
| [`tools/`](tools/) | registry generator, ledger, doc check, verification gate |

## How the project moves

The work is split into **eight scheduled lanes**, one cron each, staggered through a
15-minute round. A work package walks the pipeline, one lane per stage:

| Lane | Minute | Status it reads → writes |
|---|---:|---|
| research | 0 | `pending` → `briefed` |
| implement | 2 | `briefed` → `implemented` |
| verify | 5 | `implemented` → `verified` / `needs-fix` |
| review | 7 | `verified` → `reviewed` / `needs-fix` |
| bug-fix | 9 | `needs-fix` → `implemented` / `blocked` |
| integrate | 11 | `reviewed` → `merged` / `blocked` |
| docs | 13 | `merged` → changelog line |
| report | 14 | round report, Drive sync, deadline |

Every lane fires every 15 minutes for the nine-hour window in `ops/state.json`.

`main` is never red: nothing merges unless `bash tools/verify.sh` is green on the branch and
again after the merge; a merge that breaks the gate is reverted in the same run.

## Quick start

```bash
npm install
bash tools/verify.sh          # the gate
python3 tools/ledger.py status
node dist/src/main.js --version
```
