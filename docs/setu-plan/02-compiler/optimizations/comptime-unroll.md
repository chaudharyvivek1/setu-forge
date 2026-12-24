# Comptime unrolling

**Doc ID:** OPT-019 | **Type:** optimisation | **Owner:** [opt-comptime-unroll-agent](../../05-agents/opt-comptime-unroll-agent.md)

> Unrolls a loop whose bounds are comptime constants.

| At a glance | |
|---|---|
| Kind | control |
| Correctness risk | Code size. |
| Owner agent | [opt-comptime-unroll-agent](../../05-agents/opt-comptime-unroll-agent.md) |

## What it does

Unrolls a loop whose bounds are comptime constants.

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
- Previous: [Memoise pure functions](memoise-pure.md)
- Next: [Effect handler inlining](effect-handler-inline.md)
