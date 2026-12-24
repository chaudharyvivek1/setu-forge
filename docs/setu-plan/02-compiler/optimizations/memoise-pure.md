# Memoise pure functions

**Doc ID:** OPT-018 | **Type:** optimisation | **Owner:** [opt-memoise-pure-agent](../../05-agents/opt-memoise-pure-agent.md)

> Caches a pure function's result per argument tuple when @memo is set.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | Purity and a memory cap are required. |
| Owner agent | [opt-memoise-pure-agent](../../05-agents/opt-memoise-pure-agent.md) |

## What it does

Caches a pure function's result per argument tuple when @memo is set.

## Correctness risk

Purity and a memory cap are required.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Scalar replacement of aggregates](sroa.md)
- Next: [Comptime unrolling](comptime-unroll.md)
