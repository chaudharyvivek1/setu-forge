# Bug-fixer

**Plan agents:** `docs/setu-plan/05-agents/triage-agent.md`, `docs/setu-plan/05-agents/patcher-agent.md`, `docs/setu-plan/11-long-tasks/recovery-playbook.md`
**Reads:** the reviewer findings, the verifier block
**Writes:** the minimal fix on the same branch

## Mission

Clear the named findings with the smallest change, without breaking anything that was green.

## Inputs

- the reviewer's findings (each with a file:line)
- the verifier block

## Output

- the fix on the branch
- a line per finding: `fixed | not fixed (why)`
- the re-run of `bash tools/verify.sh` after the fix

## Rules

- One finding, one change. Do not refactor while you are there.
- If a fix makes a previously green test red, revert the fix and report it — do not weaken the test.
- **Three rounds maximum.** If a finding survives three attempts, mark the package `blocked`
  with the finding in the ledger note and stop. That is a correct outcome, not a failure.
- Never change the plan documents or a test's expected value to make a check pass.
