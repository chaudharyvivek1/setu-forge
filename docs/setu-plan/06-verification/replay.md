# Replay claim

**Doc ID:** VER-010 | **Type:** verification claim | **Owner:** [verify-replay-agent](../05-agents/verify-replay-agent.md)

> A recorded run reproduces exactly.

| At a glance | |
|---|---|
| Claim | A recorded run reproduces exactly. |
| Method | Effect handlers record their answers; the replay harness compares outputs. |
| Owner agent | [verify-replay-agent](../05-agents/verify-replay-agent.md) |

## Claim

A recorded run reproduces exactly.

## Method

Effect handlers record their answers; the replay harness compares outputs.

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
- Previous: [Determinism claim](determinism.md)
- Next: [Folding preserves value](fold-value.md)
