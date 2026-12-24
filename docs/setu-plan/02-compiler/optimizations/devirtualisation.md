# Devirtualisation

**Doc ID:** OPT-012 | **Type:** optimisation | **Owner:** [opt-devirtualisation-agent](../../05-agents/opt-devirtualisation-agent.md)

> Turns a dynamic dispatch into a direct call when the concrete type is known.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | Type must be exact. |
| Owner agent | [opt-devirtualisation-agent](../../05-agents/opt-devirtualisation-agent.md) |

## What it does

Turns a dynamic dispatch into a direct call when the concrete type is known.

## Correctness risk

Type must be exact.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Bounds check elision](bounds-check-elision.md)
- Next: [String builder fusion](string-builder-fusion.md)
