# Cancellation is observable

**Doc ID:** VER-019 | **Type:** verification claim | **Owner:** [verify-cancel-visible-agent](../05-agents/verify-cancel-visible-agent.md)

> A cancelled task returns an error, never silence.

| At a glance | |
|---|---|
| Claim | A cancelled task returns an error, never silence. |
| Method | Unit cases for cancellation at each await point. |
| Owner agent | [verify-cancel-visible-agent](../05-agents/verify-cancel-visible-agent.md) |

## Claim

A cancelled task returns an error, never silence.

## Method

Unit cases for cancellation at each await point.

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
- Previous: [Lock order is acyclic](lock-order.md)
- Next: [Budget stops the agent](budget-stop.md)
