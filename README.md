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
| [`ops/CYCLE.md`](ops/CYCLE.md) | the runbook each scheduled cycle follows |
| [`ops/ledger.json`](ops/ledger.json) | one entry per work package (150): status, branch, cycle |
| [`ops/targets.json`](ops/targets.json) | the numbers the plan is measured against |
| [`ops/runs/`](ops/runs/) | one report per cycle |
| [`src/`](src/) | the `setuc` compiler (TypeScript, Node 20) |
| [`tools/`](tools/) | registry generator, ledger, doc check, verification gate |

## How the project moves

A scheduled cycle runs every 15 minutes for the nine-hour window recorded in
`ops/state.json`. Each cycle:

1. picks up to three work packages from the ledger (`python3 tools/ledger.py next`);
2. branches `cycle/<NNN>/<wp-id>-<slug>` for each one;
3. fans out sub-agents per role — researcher, implementer, verifier, reviewer, bug-fixer,
   documentarian, integrator (`agents/roles/`);
4. runs the gate (`bash tools/verify.sh`);
5. merges into `main` **only** when the gate is green and the reviewer says SHIP — and
   verifies `main` again after the merge;
6. writes `ops/runs/cycle-<NNN>.md` and mirrors state, ledger and report to the Google Drive
   folder "Setu Forge — External Store".

`main` is never red: a merge that breaks the gate is reverted in the same cycle.

## Quick start

```bash
npm install
bash tools/verify.sh          # the gate
python3 tools/ledger.py status
node dist/src/main.js --version
```
