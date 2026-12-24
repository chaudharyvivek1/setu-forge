# Type soundness claim

**Doc ID:** VER-001 | **Type:** verification claim | **Owner:** [verify-type-soundness-agent](../05-agents/verify-type-soundness-agent.md)

> A well-typed program does not get stuck at runtime.

| At a glance | |
|---|---|
| Claim | A well-typed program does not get stuck at runtime. |
| Method | Progress and preservation argument over HIR, checked against the corpus. |
| Owner agent | [verify-type-soundness-agent](../05-agents/verify-type-soundness-agent.md) |

## Claim

A well-typed program does not get stuck at runtime.

## Method

Progress and preservation argument over HIR, checked against the corpus.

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
- Next: [Exhaustiveness claim](exhaustiveness.md)
