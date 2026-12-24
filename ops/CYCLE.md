# The Setu Forge cycle

This is the runbook a scheduled run follows. One run of the scheduled task executes
**exactly one cycle**. A cycle takes one or more work packages from the ledger, builds them
on their own branches with sub-agents, verifies them, and merges only what is green into
`main`.

`main` is never allowed to be red. If it goes red, the cycle reverts the merge that broke it
before it does anything else.

---

## 0. Boot (every run)

```bash
git clone https://github.com/chaudharyvivek1/setu-forge.git /scratch/work/setu-forge
cd /scratch/work/setu-forge
cat ops/state.json
python3 tools/ledger.py status
```

Read, in this order: `AGENTS.md`, `ops/state.json`, `ops/targets.json`, the ledger summary
from `python3 tools/ledger.py status`, and the plan page for the work package you pick.

### Deadline check (do this first)

`ops/state.json` has a `deadline` (UTC) and a `cron_id`. `python3 tools/cycle.py deadline`
prints the seconds left in the window and exits 3 when it is over. If the window is over:

1. Set `state.status` to `"complete"` and `state.finished_at` to now.
2. Write `ops/runs/final-report.md` (what merged, what is open, the ledger counts).
3. Commit, push to `main`, sync the report and state to the Drive store (section 8).
4. Pause the scheduled task: call the platform `cron` tool with `action: "pause"` and
   `cron_id` from `state.json`. If the cron tool is not available in this run, say so in
   the reply — the schedule will be paused by hand.
5. Stop. Do not start a cycle after the deadline.

---

## 1. Pick work

```bash
python3 tools/cycle.py begin          # prints the new cycle number <NNN>
python3 tools/ledger.py next --limit 3
```

`next` returns up to three pending work packages in phase order, then by id, skipping any
package whose prerequisites (the previous package in the same area) is not merged yet. It
returns `[]` when the plan is finished — then go to section 7 (finished).

Rules for picking:

- At most **3 work packages per cycle**. Prefer one package done properly over three done
  badly. If a package is large (estimate above 5 engineer-days), take one.
- A package already `in-progress` on a branch from an earlier cycle is picked first: continue
  its branch instead of starting a new one.
- Read the package page (`docs/setu-plan/07-engineering/workpackages/WP-NNN.md`) and the
  spec pages it names before writing any code.

## 2. Branch

One work package, one branch, one reviewer (plan: `docs/setu-plan/09-process/branching.md`).

```bash
git checkout main && git pull
git checkout -b cycle/<NNN>/<wp-id>-<short-slug>     # e.g. cycle/012/WP-002-lexer
```

`<NNN>` is the zero-padded cycle number from `state.json` (increment it once at the start of
the cycle and write it back).

Mark the package `in-progress` in the ledger with the branch name as soon as the branch exists:

```bash
python3 tools/ledger.py set WP-002 in-progress --branch cycle/012/WP-002-lexer --cycle 12
```

## 3. Sub-agent fan-out

Use sub-agents for the work; the orchestrator (this session) only routes and merges.
Spawn them with the `delegate_task` tool, as many at once as the platform allows, one per
(work package × role). The role definitions are in `agents/roles/`. Each delegation must be
self-contained: the sub-agent has no memory of this conversation.

Keep the fan-out at the platform's concurrent cap (a refused delegation means the cap is
reached — wait for one to return and reuse the slot). Every sub-agent gets: the brief path,
the branch name, the exact files it owns, and the sentence "return files, do not push".

| Role | `agents/roles/` | What it returns |
|---|---|---|
| Researcher | `researcher.md` | a brief: scope, files, spec quotes, acceptance test plan |
| Implementer | `implementer.md` | the code + tests on the branch |
| Verifier | `verifier.md` | verify output, test run, failures with evidence |
| Reviewer | `reviewer.md` | SHIP or BLOCK, with findings and file:line |
| Bug-fixer | `bugfixer.md` | the minimal fix for the named findings |
| Documentarian | `documentarian.md` | the doc update and changelog line |
| Integrator | `integrator.md` | the merge verdict and the merged commit |

Order per work package:

1. **Researcher** first — it reads the plan pages. Its brief is written to
   `ops/briefs/<wp-id>.md` and passed to every later agent.
2. **Implementer** — writes the code and the failing-first test on the branch.
3. **Verifier** and **Reviewer** run in parallel on the same diff.
4. **Bug-fixer** — one pass per round of findings. At most **3 rounds**. If findings remain
   after round 3 the package is `blocked`, the branch is kept, and the cycle moves on.
5. **Documentarian** — updates the plan/reference page and adds the changelog line.
6. **Integrator** — merges only if the gate in section 4 is green.

Sub-agents never push, merge, or touch `main`. They work in their own sandbox and return
files; the orchestrator commits.

## 4. The gate (a merge is allowed only if all of these are true)

1. `bash tools/verify.sh` exits 0 on the branch (registry check, docs link check, typecheck,
   build, tests, determinism check).
2. The package has a test that **fails before** the change and **passes after** it — the
   verifier records both runs.
3. The reviewer returns SHIP with no open finding.
4. The diff touches only files the brief named. Scope growth is a new ledger entry, not a
   bigger diff.

If any gate fails: fix it (section 3, rounds), or mark the package `blocked` and stop
touching that branch. Never merge on "it is probably fine".

## 5. Merge into main

```bash
git checkout main && git pull
git merge --squash cycle/<NNN>/<wp-id>-<slug>
git commit -m "feat(<area>): <title>" -m "WP: WP-002" -m "Cycle: 12"
bash tools/verify.sh          # must still exit 0 on main after the merge
git push origin main
```

If `verify.sh` fails on `main` after the merge, revert immediately
(`git revert --no-edit HEAD && git push origin main`), mark the package `blocked` with the
failure in the ledger, and record it in the run report. A red `main` is the one thing this
cycle exists to prevent.

After a green merge:

```bash
git branch -d cycle/<NNN>/<wp-id>-<slug>
git push origin --delete cycle/<NNN>/<wp-id>-<slug>   # only if the branch was pushed
python3 tools/ledger.py set WP-002 merged --cycle 12 --branch cycle/012/WP-002-lexer
```

Conventional commits with the work package id in the footer
(`docs/setu-plan/09-process/commit-style.md`).

## 6. Record the cycle

- `python3 tools/cycle.py end --merged <n> --blocked <n>` → updates `ops/state.json`
  (cycle counters, `last_cycle`, `last_verified_at`).
- `python3 tools/ledger.py status` → the new counts.
- `ops/runs/cycle-<NNN>.md`: what was picked, what merged, what is blocked and why, the gate
  output summary, the ledger counts before/after. Keep it under 40 lines.
- Commit the ops changes to `main` with `chore(ops): cycle <NNN> report` and push.
- Sync to the Drive store (section 8).

## 7. When the plan is finished

`python3 tools/ledger.py next` returns `[]` and every target in `ops/targets.json` is met.
Then: write `ops/runs/final-report.md`, set `state.status = "complete"`, pause the cron, stop.

## 8. The Drive store (external data)

The Drive folder "Setu Forge — External Store" holds the state that outlives the repo's
history. Folder ids are in `ops/state.json` under `drive`:

| Sub-folder | Holds |
|---|---|
| `state` | a copy of `ops/state.json` and `ops/targets.json`, one file per cycle (`state-cycle-<NNN>.json`) plus `latest.json` |
| `ledger` | a copy of `ops/ledger.json` (`ledger-cycle-<NNN>.json`) plus `latest.json` |
| `reports` | a copy of `ops/runs/cycle-<NNN>.md` |
| `plan-docs` | the master plan text and the plan index (static) |

Use the Google Drive tools (`GOOGLEDRIVE_CREATE_FILE_FROM_TEXT` for text files). A Drive
failure does not block the cycle: note it in the run report and continue — the repo is the
source of truth, Drive is the mirror. The master plan PDF stays in the repo
(`docs/Setu_Master_Plan.pdf`): a binary upload needs an upload key this sandbox does not
have, so `plan-docs` holds the plan text and the index instead.

## 9. Budget and stop rules

- One cycle must finish inside the schedule interval (15 minutes). If time runs out, leave
  the branch, mark the package `in-progress`, write the run report, and stop. The next cycle
  continues it.
- Never push a red `main`. Never force-push. Never delete a branch that is `blocked`.
- Never change the plan documents (`docs/setu-plan/**`) to make a check pass. The plan is the
  spec; the code moves toward it.
- Two failed attempts at the same cause: stop, write the failure into the ledger note, move on.
