# Model reply is validated

**Doc ID:** VER-022 | **Type:** verification claim | **Owner:** [verify-llm-schema-agent](../05-agents/verify-llm-schema-agent.md)

> A reply is bound only after it validates against T.

| At a glance | |
|---|---|
| Claim | A reply is bound only after it validates against T. |
| Method | Unit cases with a malformed reply and a repaired reply. |
| Owner agent | [verify-llm-schema-agent](../05-agents/verify-llm-schema-agent.md) |

## Claim

A reply is bound only after it validates against T.

## Method

Unit cases with a malformed reply and a repaired reply.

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
- Previous: [Handoff payload matches](handoff-typed.md)
- Next: [Summary hash tracks source](summary-hash.md)
