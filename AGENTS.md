# AGENTS.md — how agents work in this repository

Setu Forge builds the Setu language and the `setuc` compiler from the plan in
`docs/setu-plan/`. This file is the operating contract for every agent that touches the repo.

## Read first

1. `docs/setu-plan/00-overview/architecture.md` — what the compiler is.
2. `docs/setu-plan/00-overview/roadmap.md` — the six phases and their gates.
3. `ops/CYCLE.md` — the eight scheduled lanes and the status each one owns.
4. `ops/ledger.json` — which work package is at which stage.

## The rules

- **One work package, one branch, one reviewer.** Branch name `cycle/<NNN>/<wp-id>-<slug>`.
- **`main` is always green.** Nothing merges unless `bash tools/verify.sh` exits 0 on the
  branch *and* after the merge on `main`. A red `main` is reverted first, then explained.
- **A test fails before the change and passes after it.** A package without that evidence is
  not done (plan: `docs/setu-plan/09-process/pr-checklist.md`).
- **No silent scope growth.** A package does what its page says. Anything else is a new
  ledger entry or a handoff to the orchestrator.
- **Never edit the plan to pass a check.** `docs/setu-plan/**` is the spec. The code moves
  toward it. A real defect in the plan is recorded in `ops/runs/` and left for a human.
- **Sub-agents do not push or merge.** They return work to the orchestrator, who commits.
- **Conventional commits**, work package id in the footer:
  `feat(frontend): grammar file v0.1` + `WP: WP-001`.
- **The commit identity is the owner's** (`ops/owner.json`): run `bash tools/git-identity.sh`
  once per clone. The pre-commit hook blocks any other `user.email`. Never a lane identity.
- **Budgets**: 30k tokens and 10 minutes for a role sub-agent; one cycle fits in 15 minutes.
- **Handoff is a payload, not a chat.** Files changed, test evidence, open question.

## Where things live

| Path | What it is |
|---|---|
| `docs/setu-plan/` | the 2,210-page plan: overview, language, compiler, stdlib, backends, agents, verification, engineering, testing, process, research, long-tasks |
| `docs/Setu_Master_Plan.pdf` | the 25-page master plan |
| `agents/registry.json` | the fleet: 1,017 sub-agents generated from the plan docs |
| `agents/roles/` | the seven roles a cycle uses (researcher, implementer, verifier, reviewer, bug-fixer, documentarian, integrator) |
| `ops/CYCLE.md` | the eight scheduled lanes and the pipeline |
| `ops/lanes.json` | one scheduled task per lane: schedule, cron id, runbook |
| `ops/lanes/` | the runbook for each lane (research, implement, verify, review, bugfix, integrate, docs, report) |
| `ops/state.json` | round number, deadline, Drive folder ids |
| `ops/ledger.json` | one entry per work package: status, branch, round |
| `ops/briefs/`, `ops/verifies/`, `ops/reviews/` | the evidence each lane writes for a work package |
| `ops/targets.json` | the numbers the plan is measured against |
| `ops/runs/` | one report per round |
| `tools/` | the generator, the ledger, the doc check, the verification gate |
| `src/`, `tests/` | the `setuc` compiler in TypeScript (Node 20) |

## Tools you will use

```bash
python3 tools/ledger.py status                      # where the project is
python3 tools/ledger.py next --status pending       # what your lane picks up
python3 tools/cycle.py round                        # the current round number
python3 tools/cycle.py deadline                     # seconds left (exit 3 = over)
python3 tools/gen_registry.py --check               # registry is in sync with the docs
python3 tools/check_docs.py                         # plan links, index counts, owners
bash tools/verify.sh                                # the gate — exit 0 only when green
```
