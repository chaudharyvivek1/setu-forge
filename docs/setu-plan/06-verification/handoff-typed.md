# Handoff payload matches

**Doc ID:** VER-021 | **Type:** verification claim | **Owner:** [verify-handoff-typed-agent](../05-agents/verify-handoff-typed-agent.md)

> A handoff payload has the target agent's input type.

| At a glance | |
|---|---|
| Claim | A handoff payload has the target agent's input type. |
| Method | Compile-time check plus a negative corpus case. |
| Owner agent | [verify-handoff-typed-agent](../05-agents/verify-handoff-typed-agent.md) |

## Claim

A handoff payload has the target agent's input type.

## Method

Compile-time check plus a negative corpus case.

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
- Previous: [Budget stops the agent](budget-stop.md)
- Next: [Model reply is validated](llm-schema.md)
