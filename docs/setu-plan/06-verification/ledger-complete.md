# Ledger completeness

**Doc ID:** VER-041 | **Type:** verification claim | **Owner:** [verify-ledger-complete-agent](../05-agents/verify-ledger-complete-agent.md)

> A completed task has no ledger line in the applied state.

| At a glance | |
|---|---|
| Claim | A completed task has no ledger line in the applied state. |
| Method | The ledger reader rejects a completion with an open line. |
| Owner agent | [verify-ledger-complete-agent](../05-agents/verify-ledger-complete-agent.md) |

## Claim

A completed task has no ledger line in the applied state.

## Method

The ledger reader rejects a completion with an open line.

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
- Previous: [Source maps are complete](source-map.md)
- Next: [Checkpoint resume](checkpoint-resume.md)
