# Function inlining

**Doc ID:** OPT-005 | **Type:** optimisation | **Owner:** [opt-inlining-agent](../../05-agents/opt-inlining-agent.md)

> Replaces a call with the callee body when the budget allows.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | Code size growth. |
| Owner agent | [opt-inlining-agent](../../05-agents/opt-inlining-agent.md) |

## What it does

Replaces a call with the callee body when the budget allows.

## Correctness risk

Code size growth.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Common subexpression elimination](cse.md)
- Next: [Tail call to loop](tail-call-loop.md)
