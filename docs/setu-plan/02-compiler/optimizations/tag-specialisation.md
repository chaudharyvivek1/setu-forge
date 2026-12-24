# Enum tag specialisation

**Doc ID:** OPT-016 | **Type:** optimisation | **Owner:** [opt-tag-specialisation-agent](../../05-agents/opt-tag-specialisation-agent.md)

> Uses an integer tag when the enum fits in a small int.

| At a glance | |
|---|---|
| Kind | control |
| Correctness risk | Layout change only. |
| Owner agent | [opt-tag-specialisation-agent](../../05-agents/opt-tag-specialisation-agent.md) |

## What it does

Uses an integer tag when the enum fits in a small int.

## Correctness risk

Layout change only.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Match decision tree](match-decision-tree.md)
- Next: [Scalar replacement of aggregates](sroa.md)
