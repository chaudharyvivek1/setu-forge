# Tail call to loop

**Doc ID:** OPT-006 | **Type:** optimisation | **Owner:** [opt-tail-call-loop-agent](../../05-agents/opt-tail-call-loop-agent.md)

> Turns a @tailcall recursion into a loop.

| At a glance | |
|---|---|
| Kind | control |
| Correctness risk | Only for proven tail position. |
| Owner agent | [opt-tail-call-loop-agent](../../05-agents/opt-tail-call-loop-agent.md) |

## What it does

Turns a @tailcall recursion into a loop.

## Correctness risk

Only for proven tail position.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Function inlining](inlining.md)
- Next: [Loop-invariant hoisting](loop-invariant-hoist.md)
