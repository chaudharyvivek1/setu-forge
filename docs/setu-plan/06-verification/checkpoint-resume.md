# Checkpoint resume

**Doc ID:** VER-042 | **Type:** verification claim | **Owner:** [verify-checkpoint-resume-agent](../05-agents/verify-checkpoint-resume-agent.md)

> A resumed session rebuilds the same ledger and assumption state.

| At a glance | |
|---|---|
| Claim | A resumed session rebuilds the same ledger and assumption state. |
| Method | Resume in a fresh process and compare the two records. |
| Owner agent | [verify-checkpoint-resume-agent](../05-agents/verify-checkpoint-resume-agent.md) |

## Claim

A resumed session rebuilds the same ledger and assumption state.

## Method

Resume in a fresh process and compare the two records.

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
- Previous: [Ledger completeness](ledger-complete.md)
- Next: [Assumption expiry fires](assumption-expiry.md)
