# Loop unrolling

**Doc ID:** OPT-008 | **Type:** optimisation | **Owner:** [opt-loop-unroll-agent](../../05-agents/opt-loop-unroll-agent.md)

> Duplicates a loop body with a constant trip count up to a limit.

| At a glance | |
|---|---|
| Kind | loop |
| Correctness risk | Code size. |
| Owner agent | [opt-loop-unroll-agent](../../05-agents/opt-loop-unroll-agent.md) |

## What it does

Duplicates a loop body with a constant trip count up to a limit.

## Correctness risk

Code size.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Loop-invariant hoisting](loop-invariant-hoist.md)
- Next: [Escape analysis](escape-analysis.md)
