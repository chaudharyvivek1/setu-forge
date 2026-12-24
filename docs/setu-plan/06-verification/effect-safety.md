# Effect safety claim

**Doc ID:** VER-003 | **Type:** verification claim | **Owner:** [verify-effect-safety-agent](../05-agents/verify-effect-safety-agent.md)

> A pure function performs no effect.

| At a glance | |
|---|---|
| Claim | A pure function performs no effect. |
| Method | Effect inference rules plus handler resolution; tested by the effect suite. |
| Owner agent | [verify-effect-safety-agent](../05-agents/verify-effect-safety-agent.md) |

## Claim

A pure function performs no effect.

## Method

Effect inference rules plus handler resolution; tested by the effect suite.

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
- Previous: [Exhaustiveness claim](exhaustiveness.md)
- Next: [Borrow safety claim](borrow-safety.md)
