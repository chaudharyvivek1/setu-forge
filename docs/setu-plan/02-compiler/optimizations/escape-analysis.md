# Escape analysis

**Doc ID:** OPT-009 | **Type:** optimisation | **Owner:** [opt-escape-analysis-agent](../../05-agents/opt-escape-analysis-agent.md)

> Moves a non-escaping allocation to the stack.

| At a glance | |
|---|---|
| Kind | memory |
| Correctness risk | Aliasing must be proven. |
| Owner agent | [opt-escape-analysis-agent](../../05-agents/opt-escape-analysis-agent.md) |

## What it does

Moves a non-escaping allocation to the stack.

## Correctness risk

Aliasing must be proven.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Loop unrolling](loop-unroll.md)
- Next: [Strength reduction](strength-reduction.md)
