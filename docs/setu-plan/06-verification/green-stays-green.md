# A green test stays green

**Doc ID:** VER-058 | **Type:** verification claim | **Owner:** [verify-green-stays-green-agent](../05-agents/verify-green-stays-green-agent.md)

> A test that passed at a checkpoint still passes at the next.

| At a glance | |
|---|---|
| Claim | A test that passed at a checkpoint still passes at the next. |
| Method | Gate runner result comparison. |
| Owner agent | [verify-green-stays-green-agent](../05-agents/verify-green-stays-green-agent.md) |

## Claim

A test that passed at a checkpoint still passes at the next.

## Method

Gate runner result comparison.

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
- Previous: [Ledger match on the final diff](scope-ratio.md)
- Next: [Mistake classes fall](mistake-class-drop.md)
