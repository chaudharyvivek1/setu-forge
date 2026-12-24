# Determinism claim

**Doc ID:** VER-009 | **Type:** verification claim | **Owner:** [verify-determinism-agent](../05-agents/verify-determinism-agent.md)

> The same input produces byte-identical output.

| At a glance | |
|---|---|
| Claim | The same input produces byte-identical output. |
| Method | Two builds compared by hash in CI on every commit. |
| Owner agent | [verify-determinism-agent](../05-agents/verify-determinism-agent.md) |

## Claim

The same input produces byte-identical output.

## Method

Two builds compared by hash in CI on every commit.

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
- Previous: [Cross-target parity claim](cross-target-parity.md)
- Next: [Replay claim](replay.md)
