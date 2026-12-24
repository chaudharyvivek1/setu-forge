# Budget stops the agent

**Doc ID:** VER-020 | **Type:** verification claim | **Owner:** [verify-budget-stop-agent](../05-agents/verify-budget-stop-agent.md)

> An agent over budget stops at the next step boundary.

| At a glance | |
|---|---|
| Claim | An agent over budget stops at the next step boundary. |
| Method | Runtime unit test with a token budget of one call. |
| Owner agent | [verify-budget-stop-agent](../05-agents/verify-budget-stop-agent.md) |

## Claim

An agent over budget stops at the next step boundary.

## Method

Runtime unit test with a token budget of one call.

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
- Previous: [Cancellation is observable](cancel-visible.md)
- Next: [Handoff payload matches](handoff-typed.md)
