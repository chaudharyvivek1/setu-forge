# Integrate — round 007

**Nothing merged: the ledger has no `reviewed` package.**

## Gate on `main` at start

- `git checkout main && git pull && bash tools/verify.sh` → exit 1, **VERIFY FAILED**.
- Single failure, unchanged from rounds 003–006: `release: the checklist reads the repository's own release facts`
  → `ledger-complete`: 40 entries in `ops/ledger.json` that the index (`ops/workpackages.json`) does not list
  (WP-4.1.1 … WP-5.5.4). Every other gate check passes (build, typecheck, determinism, docs, catalogue, benchmark).

## Root cause and why nothing was reverted

- Same finding as `ops/runs/round-003.md`, `round-004.md`, `round-005/integrate.md` and `round-006/integrate.md`.
- The breaker is `f5928903` — *chore(ops): schedule phases 4-5 on one shared branch ai/phase-4-5* — which added the
  40 phase 4-5 packages to `ops/ledger.json` without matching `ops/workpackages.json` entries (the plan pages under
  `docs/setu-plan/07-engineering/workpackages/` do not exist yet).
- The last commit on `main` (`6a59d906`, *chore(ops): round 006 report*) is not the breaker; reverting it would not
  make the gate green. Reverting `f5928903` would drop the phase 4-5 schedule, its 40 ledger entries and briefs, so
  it was not reverted.

## Packages

- `python3 tools/ledger.py next --status reviewed --limit 3` → `[]`
  (merged 150, pending 28, briefed 12, in-progress 0, reviewed 0, blocked 0).
- Merged: none. Blocked: none. `ai/phase-4-5` untouched (not deleted, not force-pushed).

## Gate on `main` after this run

- `bash tools/verify.sh` → still exit 1 (unchanged: the `ledger-complete` failure above).
