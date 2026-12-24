# Copy propagation

**Doc ID:** OPT-002 | **Type:** optimisation | **Owner:** [opt-copy-propagation-agent](../../05-agents/opt-copy-propagation-agent.md)

> Replaces a copy with its source value when it is safe.

| At a glance | |
|---|---|
| Kind | scalar |
| Correctness risk | None. |
| Owner agent | [opt-copy-propagation-agent](../../05-agents/opt-copy-propagation-agent.md) |

## What it does

Replaces a copy with its source value when it is safe.

## Correctness risk

None.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Constant folding](constant-folding.md)
- Next: [Dead code elimination](dce.md)
