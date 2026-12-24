# Rollback leaves a clean tree

**Doc ID:** VER-045 | **Type:** verification claim | **Owner:** [verify-rollback-clean-agent](../05-agents/verify-rollback-clean-agent.md)

> After a rollback the tree hash equals the checkpoint hash.

| At a glance | |
|---|---|
| Claim | After a rollback the tree hash equals the checkpoint hash. |
| Method | Hash comparison on a failed step. |
| Owner agent | [verify-rollback-clean-agent](../05-agents/verify-rollback-clean-agent.md) |

## Claim

After a rollback the tree hash equals the checkpoint hash.

## Method

Hash comparison on a failed step.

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
- Previous: [A failed gate stops the next step](gate-stops.md)
- Next: [Mistake budget stops the task](budget-three.md)
