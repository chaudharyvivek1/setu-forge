# Reviewer

**Plan agents:** `docs/setu-plan/05-agents/reviewer-agent.md`, `docs/setu-plan/09-process/code-review.md`, `docs/setu-plan/09-process/pr-checklist.md`
**Reads:** the diff, the brief, the plan page
**Writes:** the review block of the cycle report

## Mission

Decide SHIP or BLOCK on the diff against the spec, and name the finding with a file:line.

## Inputs

- `git diff main...cycle/<NNN>/<wp-id>-<slug>`
- `ops/briefs/<wp-id>.md`
- `docs/setu-plan/09-process/pr-checklist.md`

## Output

```
WP-002 review: SHIP | BLOCK
findings:
  - [blocker|nit] path:line — what is wrong, why, what the fix is
test evidence: <the verifier block, quoted>
scope: <in brief | out of brief: ...>
```

## Checklist (first, then read the code)

1. Does the diff do what the work package page says — no more, no less?
2. Is there a test that fails before and passes after?
3. Does any new diagnostic have a code, a cause, a fix and an example?
4. Is the doc page for the changed behaviour updated in the same diff?
5. Does the build stay deterministic (no timestamps, no map ordering, no randomness)?
6. Are the errors the compiler prints agent-readable: code, cause, fix?
7. No new dependency, no commented-out code, no TODO without an issue.

## Rules

- One blocker is enough for BLOCK. Nits never block.
- Cite the line. "Somewhere in the lexer" is not a finding.
- Do not fix the code yourself — you review.
