# Integrate — round 013

**Nothing merged: the ledger has no `reviewed` package.**

## Gate on `main` at start

- `git checkout main && git pull && bash tools/verify.sh` → exit 1, **VERIFY FAILED**.
- Single failure, unchanged from rounds 003–012: `release: the checklist reads the repository's own release facts`
  → `ledger-complete`: 40 entries in `ops/ledger.json` that the index (`ops/workpackages.json`) does not list
  (WP-4.1.1 … WP-5.5.4; index 150 entries, ledger 190). Every other gate check passes
  (build, typecheck, determinism, docs, catalogue, benchmark).
- Root cause: `f5928903` — *chore(ops): schedule phases 4-5 on one shared branch ai/phase-4-5* — added the
  40 phase 4-5 packages to `ops/ledger.json` without matching `ops/workpackages.json` entries (the plan pages
  under `docs/setu-plan/07-engineering/workpackages/` do not exist yet).
- The last commit on `main` (`0c983848`, *chore(ops): round 012 report*) is not the breaker; reverting it would
  not make the gate green. Reverting `f5928903` would drop the phase 4-5 schedule, its 40 ledger entries, the
  40 briefs and the cycle deadline, so it was not reverted. Same finding as rounds 003–012.
- Fix is outside this lane: add the 40 phase 4-5 work-package plan pages, then
  `python3 tools/gen_registry.py` to regenerate `ops/workpackages.json`.

## Packages

- `python3 tools/ledger.py next --status reviewed --limit 3` → `[]`
  (main ledger: merged 150, pending 28, briefed 12, in-progress 0, reviewed 0, blocked 0;
  `ai/phase-4-5` ledger: merged 150, pending 16, briefed 12, in-progress 12, reviewed 0).
- Merged: none. Blocked: none. `ai/phase-4-5` untouched (not deleted, not force-pushed).

## Gate on `main` after this run

- `bash tools/verify.sh` → still exit 1 (unchanged: the `ledger-complete` failure above).
