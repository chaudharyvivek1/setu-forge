# Incremental rebuild time

**Doc ID:** VER-029 | **Type:** verification claim | **Owner:** [verify-rebuild-time-agent](../05-agents/verify-rebuild-time-agent.md)

> A one-line edit rebuilds in under 200 ms.

| At a glance | |
|---|---|
| Claim | A one-line edit rebuilds in under 200 ms. |
| Method | The incremental benchmark on a 50k-line project. |
| Owner agent | [verify-rebuild-time-agent](../05-agents/verify-rebuild-time-agent.md) |

## Claim

A one-line edit rebuilds in under 200 ms.

## Method

The incremental benchmark on a 50k-line project.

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
- Previous: [Error escape rate](escape-rate.md)
- Next: [Token saving](token-saving.md)
