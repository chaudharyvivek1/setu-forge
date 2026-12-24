# Bounds check elision

**Doc ID:** OPT-011 | **Type:** optimisation | **Owner:** [opt-bounds-check-elision-agent](../../05-agents/opt-bounds-check-elision-agent.md)

> Removes a bounds check proven redundant by the range analysis.

| At a glance | |
|---|---|
| Kind | memory |
| Correctness risk | Requires the range analysis proof. |
| Owner agent | [opt-bounds-check-elision-agent](../../05-agents/opt-bounds-check-elision-agent.md) |

## What it does

Removes a bounds check proven redundant by the range analysis.

## Correctness risk

Requires the range analysis proof.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Strength reduction](strength-reduction.md)
- Next: [Devirtualisation](devirtualisation.md)
