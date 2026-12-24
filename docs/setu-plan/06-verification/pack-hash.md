# Pack hash covers content and model

**Doc ID:** VER-024 | **Type:** verification claim | **Owner:** [verify-pack-hash-agent](../05-agents/verify-pack-hash-agent.md)

> Two different calls never share a pack hash.

| At a glance | |
|---|---|
| Claim | Two different calls never share a pack hash. |
| Method | Hash includes content, model id and tool schema version. |
| Owner agent | [verify-pack-hash-agent](../05-agents/verify-pack-hash-agent.md) |

## Claim

Two different calls never share a pack hash.

## Method

Hash includes content, model id and tool schema version.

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
- Previous: [Summary hash tracks source](summary-hash.md)
- Next: [Diagnostic codes are stable](diagnostic-stable.md)
