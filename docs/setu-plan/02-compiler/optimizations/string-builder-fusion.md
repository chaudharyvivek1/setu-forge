# String builder fusion

**Doc ID:** OPT-013 | **Type:** optimisation | **Owner:** [opt-string-builder-fusion-agent](../../05-agents/opt-string-builder-fusion-agent.md)

> Fuses a chain of concatenations into one builder.

| At a glance | |
|---|---|
| Kind | scalar |
| Correctness risk | Semantics are identical. |
| Owner agent | [opt-string-builder-fusion-agent](../../05-agents/opt-string-builder-fusion-agent.md) |

## What it does

Fuses a chain of concatenations into one builder.

## Correctness risk

Semantics are identical.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Devirtualisation](devirtualisation.md)
- Next: [Closure specialisation](closure-specialisation.md)
