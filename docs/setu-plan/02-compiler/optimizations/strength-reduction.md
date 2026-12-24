# Strength reduction

**Doc ID:** OPT-010 | **Type:** optimisation | **Owner:** [opt-strength-reduction-agent](../../05-agents/opt-strength-reduction-agent.md)

> Replaces an expensive operation with an equivalent cheap one.

| At a glance | |
|---|---|
| Kind | scalar |
| Correctness risk | Integer overflow semantics must match. |
| Owner agent | [opt-strength-reduction-agent](../../05-agents/opt-strength-reduction-agent.md) |

## What it does

Replaces an expensive operation with an equivalent cheap one.

## Correctness risk

Integer overflow semantics must match.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Escape analysis](escape-analysis.md)
- Next: [Bounds check elision](bounds-check-elision.md)
