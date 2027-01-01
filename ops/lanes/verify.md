# Lane: verify

**Cron:** Setu Forge · verify — minute 5 of every 15-minute round
**Input status:** `implemented`
**Output status:** `verified` or `needs-fix`
**Writes:** `ops/verifies/<wp-id>.md`, `ops/ledger.json`, `ops/runs/round-<NNN>/verify.md`

**Ledger of record:** `ops/ledger.json` on the shared branch `ai/phase-4-5` — check that branch out first (`git fetch origin && git checkout ai/phase-4-5 && git pull`) and read and write the ledger there. `main`'s copy is a snapshot taken at merge time; never pick work from it.

**Before you commit:** `bash tools/git-identity.sh` (once per clone). Every commit is authored as the owner in `ops/owner.json` — never as a lane-specific identity.

## Do

1. `python3 tools/ledger.py next --status implemented --limit 3`
   Empty → say "verify: nothing to verify" and stop.
2. For each package, in a clean checkout of its branch (`git fetch origin && git checkout <branch>`):
   - `bash tools/verify.sh` — the whole gate, exit 0 required;
   - run the new test **before** the change too (checkout the base commit, run it, expect red)
     so "fails before, passes after" is evidence, not a claim;
   - run the code: `node dist/src/main.js --version` and any command the brief names.
3. Write `ops/verifies/<wp-id>.md` (verifier block from `agents/roles/verifier.md`):
   gate result, before/after, failed checks with the command and the output line.
4. Verdict:
   - all green → `python3 tools/ledger.py set <wp-id> verified --note "gate green"`
   - any red → `python3 tools/ledger.py set <wp-id> needs-fix --note "<check>: <one line>"`
5. Commit `ops/verifies/` + `ops/ledger.json` to `main` and push.
6. Write `ops/runs/round-<NNN>/verify.md`: one line per package — verdict and the first failure.

## Rules

- Run the commands; never infer the result from the diff.
- A subset of the gate is not the gate.
- Never fix the code here — that is the bug-fix lane's job. Report, do not patch.
