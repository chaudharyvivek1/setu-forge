# Exhaustiveness claim

**Doc ID:** VER-002 | **Type:** verification claim | **Owner:** [verify-exhaustiveness-agent](../05-agents/verify-exhaustiveness-agent.md)

> Every match that the compiler accepts covers all cases.

| At a glance | |
|---|---|
| Claim | Every match that the compiler accepts covers all cases. |
| Method | Pattern matrix algorithm, 400 corpus cases, 100 mutation cases. |
| Owner agent | [verify-exhaustiveness-agent](../05-agents/verify-exhaustiveness-agent.md) |

## Claim

Every match that the compiler accepts covers all cases.

## Method

Pattern matrix algorithm, 400 corpus cases, 100 mutation cases.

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
- Previous: [Type soundness claim](type-soundness.md)
- Next: [Effect safety claim](effect-safety.md)
