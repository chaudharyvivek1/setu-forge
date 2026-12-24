# Token budget trimming

**Doc ID:** OPT-025 | **Type:** optimisation | **Owner:** [opt-token-budget-trim-agent](../../05-agents/opt-token-budget-trim-agent.md)

> Drops the lowest-ranked context items to fit the token budget.

| At a glance | |
|---|---|
| Kind | agent |
| Correctness risk | Ranking must be deterministic. |
| Owner agent | [opt-token-budget-trim-agent](../../05-agents/opt-token-budget-trim-agent.md) |

## What it does

Drops the lowest-ranked context items to fit the token budget.

## Correctness risk

Ranking must be deterministic.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Prompt deduplication](agent-prompt-dedup.md)
