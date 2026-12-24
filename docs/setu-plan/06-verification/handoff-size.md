# Handoff stays within the cap

**Doc ID:** VER-047 | **Type:** verification claim | **Owner:** [verify-handoff-size-agent](../05-agents/verify-handoff-size-agent.md)

> A handoff payload is under 1500 tokens.

| At a glance | |
|---|---|
| Claim | A handoff payload is under 1500 tokens. |
| Method | Token count on every payload in the benchmark. |
| Owner agent | [verify-handoff-size-agent](../05-agents/verify-handoff-size-agent.md) |

## Claim

A handoff payload is under 1500 tokens.

## Method

Token count on every payload in the benchmark.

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
- Previous: [Mistake budget stops the task](budget-three.md)
- Next: [Stale summary is refused](stale-summary-refused.md)
