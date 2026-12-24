# Prompt deduplication

**Doc ID:** OPT-024 | **Type:** optimisation | **Owner:** [opt-agent-prompt-dedup-agent](../../05-agents/opt-agent-prompt-dedup-agent.md)

> Merges identical prompt fragments and reuses their cached result hash.

| At a glance | |
|---|---|
| Kind | agent |
| Correctness risk | Hash must include the model id. |
| Owner agent | [opt-agent-prompt-dedup-agent](../../05-agents/opt-agent-prompt-dedup-agent.md) |

## What it does

Merges identical prompt fragments and reuses their cached result hash.

## Correctness risk

Hash must include the model id.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Crypto constant folding](crypto-constant-fold.md)
- Next: [Token budget trimming](token-budget-trim.md)
