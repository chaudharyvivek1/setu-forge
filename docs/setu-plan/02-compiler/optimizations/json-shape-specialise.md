# JSON shape specialisation

**Doc ID:** OPT-022 | **Type:** optimisation | **Owner:** [opt-json-shape-specialise-agent](../../05-agents/opt-json-shape-specialise-agent.md)

> Generates a direct parser for a fixed JSON shape.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | Schema must be static. |
| Owner agent | [opt-json-shape-specialise-agent](../../05-agents/opt-json-shape-specialise-agent.md) |

## What it does

Generates a direct parser for a fixed JSON shape.

## Correctness risk

Schema must be static.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Dead import removal](dead-import-removal.md)
- Next: [Crypto constant folding](crypto-constant-fold.md)
