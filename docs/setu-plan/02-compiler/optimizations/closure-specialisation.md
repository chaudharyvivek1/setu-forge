# Closure specialisation

**Doc ID:** OPT-014 | **Type:** optimisation | **Owner:** [opt-closure-specialisation-agent](../../05-agents/opt-closure-specialisation-agent.md)

> Lifts a closure to a function when it captures nothing.

| At a glance | |
|---|---|
| Kind | call |
| Correctness risk | None. |
| Owner agent | [opt-closure-specialisation-agent](../../05-agents/opt-closure-specialisation-agent.md) |

## What it does

Lifts a closure to a function when it captures nothing.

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
- Previous: [String builder fusion](string-builder-fusion.md)
- Next: [Match decision tree](match-decision-tree.md)
