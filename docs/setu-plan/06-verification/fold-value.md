# Folding preserves value

**Doc ID:** VER-011 | **Type:** verification claim | **Owner:** [verify-fold-value-agent](../05-agents/verify-fold-value-agent.md)

> Constant folding never changes the value of an expression.

| At a glance | |
|---|---|
| Claim | Constant folding never changes the value of an expression. |
| Method | Property test over generated constant expressions. |
| Owner agent | [verify-fold-value-agent](../05-agents/verify-fold-value-agent.md) |

## Claim

Constant folding never changes the value of an expression.

## Method

Property test over generated constant expressions.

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
- Previous: [Replay claim](replay.md)
- Next: [DCE keeps effects](dce-purity.md)
