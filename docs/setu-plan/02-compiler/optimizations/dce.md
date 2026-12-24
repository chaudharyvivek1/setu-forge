# Dead code elimination

**Doc ID:** OPT-003 | **Type:** optimisation | **Owner:** [opt-dce-agent](../../05-agents/opt-dce-agent.md)

> Removes blocks and bindings whose result is never used and which are pure.

| At a glance | |
|---|---|
| Kind | control |
| Correctness risk | Impure code must not be removed. |
| Owner agent | [opt-dce-agent](../../05-agents/opt-dce-agent.md) |

## What it does

Removes blocks and bindings whose result is never used and which are pure.

## Correctness risk

Impure code must not be removed.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Copy propagation](copy-propagation.md)
- Next: [Common subexpression elimination](cse.md)
