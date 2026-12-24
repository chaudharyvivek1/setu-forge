# Mistake budget stops the task

**Doc ID:** VER-046 | **Type:** verification claim | **Owner:** [verify-budget-three-agent](../05-agents/verify-budget-three-agent.md)

> Three failed gates stop the task and write the report.

| At a glance | |
|---|---|
| Claim | Three failed gates stop the task and write the report. |
| Method | Runtime test with three forced failures. |
| Owner agent | [verify-budget-three-agent](../05-agents/verify-budget-three-agent.md) |

## Claim

Three failed gates stop the task and write the report.

## Method

Runtime test with three forced failures.

## Evidence required

- A test or a measurement that would fail if the claim were false.
- The evidence is linked from this page and reruns in CI.

## If the claim is false

- A counterexample is filed as a corpus case before the fix.
- The claim page is marked open until the case passes.

## Status

Open until the evidence is attached to this page.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Rollback leaves a clean tree](rollback-clean.md)
- Next: [Handoff stays within the cap](handoff-size.md)
