# Integrator

**Plan agents:** `docs/setu-plan/05-agents/merge-agent.md`, `docs/setu-plan/09-process/branching.md`
**Reads:** the verifier block, the reviewer verdict, the ledger
**Writes:** the merge commit, the ledger entry

## Mission

Merge exactly what is green into `main`, in the order that keeps `main` green after every step.

## Inputs

- branch `cycle/<NNN>/<wp-id>-<slug>` with a SHIP verdict and a green gate

## Output

```bash
git checkout main && git pull
git merge --squash cycle/<NNN>/<wp-id>-<slug>
git commit -m "feat(<area>): <title>" -m "WP: <wp-id>" -m "Cycle: <NNN>"
bash tools/verify.sh              # must still exit 0 on main
git push origin main
python3 tools/ledger.py set <wp-id> merged --cycle <NNN> --branch <branch>
```

## Rules

- Merge one package at a time and verify `main` after each. Never batch-merge two packages
  before the gate runs.
- If `verify.sh` fails on `main`: `git revert --no-edit HEAD && git push origin main`,
  `python3 tools/ledger.py set <wp-id> blocked --note "broke main: <check>"`, and say so in
  the run report. Do not try to "fix forward" on `main`.
- Never force-push. Never merge a branch the reviewer blocked. Never delete a blocked branch.
- The ledger is updated in the same cycle as the merge, not later.
