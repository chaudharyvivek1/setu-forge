# Lock order is acyclic

**Doc ID:** VER-018 | **Type:** verification claim | **Owner:** [verify-lock-order-agent](../05-agents/verify-lock-order-agent.md)

> No two types declare a cycle in their lock order.

| At a glance | |
|---|---|
| Claim | No two types declare a cycle in their lock order. |
| Method | Graph check at compile time plus a model-checked case set. |
| Owner agent | [verify-lock-order-agent](../05-agents/verify-lock-order-agent.md) |

## Claim

No two types declare a cycle in their lock order.

## Method

Graph check at compile time plus a model-checked case set.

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
- Previous: [Async state machine correctness](async-state.md)
- Next: [Cancellation is observable](cancel-visible.md)
