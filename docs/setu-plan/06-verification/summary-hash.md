# Summary hash tracks source

**Doc ID:** VER-023 | **Type:** verification claim | **Owner:** [verify-summary-hash-agent](../05-agents/verify-summary-hash-agent.md)

> A summary is valid only for the source it describes.

| At a glance | |
|---|---|
| Claim | A summary is valid only for the source it describes. |
| Method | Hash comparison on every read; a stale summary is rejected. |
| Owner agent | [verify-summary-hash-agent](../05-agents/verify-summary-hash-agent.md) |

## Claim

A summary is valid only for the source it describes.

## Method

Hash comparison on every read; a stale summary is rejected.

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
- Previous: [Model reply is validated](llm-schema.md)
- Next: [Pack hash covers content and model](pack-hash.md)
