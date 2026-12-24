# Match decision tree

**Doc ID:** OPT-015 | **Type:** optimisation | **Owner:** [opt-match-decision-tree-agent](../../05-agents/opt-match-decision-tree-agent.md)

> Turns a match into an optimal decision tree over tags and values.

| At a glance | |
|---|---|
| Kind | control |
| Correctness risk | None. |
| Owner agent | [opt-match-decision-tree-agent](../../05-agents/opt-match-decision-tree-agent.md) |

## What it does

Turns a match into an optimal decision tree over tags and values.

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
- Previous: [Closure specialisation](closure-specialisation.md)
- Next: [Enum tag specialisation](tag-specialisation.md)
