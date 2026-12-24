# Loop-invariant hoisting

**Doc ID:** OPT-007 | **Type:** optimisation | **Owner:** [opt-loop-invariant-hoist-agent](../../05-agents/opt-loop-invariant-hoist-agent.md)

> Moves a loop-invariant pure expression out of the loop.

| At a glance | |
|---|---|
| Kind | loop |
| Correctness risk | Must be pure and non-trapping. |
| Owner agent | [opt-loop-invariant-hoist-agent](../../05-agents/opt-loop-invariant-hoist-agent.md) |

## What it does

Moves a loop-invariant pure expression out of the loop.

## Correctness risk

Must be pure and non-trapping.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Tail call to loop](tail-call-loop.md)
- Next: [Loop unrolling](loop-unroll.md)
