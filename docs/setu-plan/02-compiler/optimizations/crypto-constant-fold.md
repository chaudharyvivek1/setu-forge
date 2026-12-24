# Crypto constant folding

**Doc ID:** OPT-023 | **Type:** optimisation | **Owner:** [opt-crypto-constant-fold-agent](../../05-agents/opt-crypto-constant-fold-agent.md)

> Folds hashes of constant strings at compile time.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | Only for pure hash functions. |
| Owner agent | [opt-crypto-constant-fold-agent](../../05-agents/opt-crypto-constant-fold-agent.md) |

## What it does

Folds hashes of constant strings at compile time.

## Correctness risk

Only for pure hash functions.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [JSON shape specialisation](json-shape-specialise.md)
- Next: [Prompt deduplication](agent-prompt-dedup.md)
