# Integrate — round 013

**Nothing merged: the ledger has no `reviewed` package.**

## Gate on `main` at start

- `git checkout main && git pull && bash tools/verify.sh` → exit 1, **VERIFY FAILED**.
- Failure at start: `release: the checklist reads the repository's own release facts`
  → `ledger-complete`: 40 entries in `ops/ledger.json` that the index (`ops/workpackages.json`)
  did not list (WP-4.1.1 … WP-5.5.4; index 150 entries, ledger 190). Same failure as rounds 003–012.
- Root cause: `f5928903` — *chore(ops): schedule phases 4-5 on one shared branch ai/phase-4-5*.
  The last commit on `main` at the time (`0c983848`, *chore(ops): round 012 report*) was not the
  breaker and reverting it would not make the gate green; `f5928903` was not reverted (it carries
  the phase 4-5 schedule, ledger entries, briefs and deadline). Nothing reverted this run.

## Mid-run: another lane fixed the ledger gap

- While this lane was running, `eff2daae` — *fix(plan): add the 40 phase 4-5 work-package pages and
  regenerate the registry* — landed on `main` and the ledger was rebased onto it.
- Re-ran `bash tools/verify.sh` on `main` after pulling `eff2daae` → still exit 1, **VERIFY FAILED**,
  but the failure moved: `ledger-complete` now passes; the single failure is now
  `fleet: owner check in CI — every document has an owner` — the acceptance test still hard-codes
  2,210 plan documents / 2,191 owned / 1,174 declared-owned, while the 40 new pages take the
  repository to 2,250 documents / 2,231 owned / 1,214 declared-owned (the owner check itself
  reports ok: 0 unowned, 0 duplicate, 0 missing, 19 structural).
- That breaker is a plan fix, not a package merge, and reverting `eff2daae` would bring back the
  `ledger-complete` failure — so it was not reverted. Fix is outside this lane: update the counts
  in `tests/fleet/owner-check.test.ts` (and its header comment) to 2,250 / 2,231 / 1,214.

## Packages

- `python3 tools/ledger.py next --status reviewed --limit 3` → `[]`
  (main ledger: merged 150, pending 28, briefed 12, in-progress 0, reviewed 0, blocked 0;
  `ai/phase-4-5` ledger at `65d9828e`: merged 150, pending 10, briefed 16, in-progress 14, reviewed 0).
- Merged: none. Blocked: none. `ai/phase-4-5` untouched (not deleted, not force-pushed).

## Gate on `main` after this run

- `bash tools/verify.sh` → exit 1, unchanged: the `owner-check` count failure above.
