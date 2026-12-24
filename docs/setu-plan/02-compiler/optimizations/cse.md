# Common subexpression elimination

**Doc ID:** OPT-004 | **Type:** optimisation | **Owner:** [opt-cse-agent](../../05-agents/opt-cse-agent.md)

> Reuses a computed pure expression within a block.

| At a glance | |
|---|---|
| Kind | scalar |
| Correctness risk | Purity must be proven. |
| Owner agent | [opt-cse-agent](../../05-agents/opt-cse-agent.md) |

## What it does

Reuses a computed pure expression within a block.

## Correctness risk

Purity must be proven.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Dead code elimination](dce.md)
- Next: [Function inlining](inlining.md)
