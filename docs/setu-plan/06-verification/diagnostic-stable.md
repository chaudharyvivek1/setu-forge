# Diagnostic codes are stable

**Doc ID:** VER-025 | **Type:** verification claim | **Owner:** [verify-diagnostic-stable-agent](../05-agents/verify-diagnostic-stable-agent.md)

> A code never changes meaning between releases.

| At a glance | |
|---|---|
| Claim | A code never changes meaning between releases. |
| Method | A golden table of code to title is checked in CI. |
| Owner agent | [verify-diagnostic-stable-agent](../05-agents/verify-diagnostic-stable-agent.md) |

## Claim

A code never changes meaning between releases.

## Method

A golden table of code to title is checked in CI.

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
- Previous: [Pack hash covers content and model](pack-hash.md)
- Next: [Fixes are applicable](fix-applies.md)
