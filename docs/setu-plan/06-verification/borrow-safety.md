# Borrow safety claim

**Doc ID:** VER-004 | **Type:** verification claim | **Owner:** [verify-borrow-safety-agent](../05-agents/verify-borrow-safety-agent.md)

> No reference is used after its owner is dropped.

| At a glance | |
|---|---|
| Claim | No reference is used after its owner is dropped. |
| Method | The borrow rules and the corpus; a runtime sanitizer for the escape cases. |
| Owner agent | [verify-borrow-safety-agent](../05-agents/verify-borrow-safety-agent.md) |

## Claim

No reference is used after its owner is dropped.

## Method

The borrow rules and the corpus; a runtime sanitizer for the escape cases.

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
- Previous: [Effect safety claim](effect-safety.md)
- Next: [Contract claim](contract-check.md)
