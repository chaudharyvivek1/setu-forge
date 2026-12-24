# Error escape rate

**Doc ID:** VER-028 | **Type:** verification claim | **Owner:** [verify-escape-rate-agent](../05-agents/verify-escape-rate-agent.md)

> Fewer than 1 in 1000 accepted programs fail a type-level test.

| At a glance | |
|---|---|
| Claim | Fewer than 1 in 1000 accepted programs fail a type-level test. |
| Method | Mutation testing and the labelled corpus. |
| Owner agent | [verify-escape-rate-agent](../05-agents/verify-escape-rate-agent.md) |

## Claim

Fewer than 1 in 1000 accepted programs fail a type-level test.

## Method

Mutation testing and the labelled corpus.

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
- Previous: [Diagnostic precision](precision-sample.md)
- Next: [Incremental rebuild time](rebuild-time.md)
