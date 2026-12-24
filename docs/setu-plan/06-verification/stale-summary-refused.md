# Stale summary is refused

**Doc ID:** VER-048 | **Type:** verification claim | **Owner:** [verify-stale-summary-refused-agent](../05-agents/verify-stale-summary-refused-agent.md)

> A summary whose hash does not match is never used.

| At a glance | |
|---|---|
| Claim | A summary whose hash does not match is never used. |
| Method | Mutate a file and read the summary. |
| Owner agent | [verify-stale-summary-refused-agent](../05-agents/verify-stale-summary-refused-agent.md) |

## Claim

A summary whose hash does not match is never used.

## Method

Mutate a file and read the summary.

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
- Previous: [Handoff stays within the cap](handoff-size.md)
- Next: [Duplicate helpers are reported](duplicate-helper.md)
