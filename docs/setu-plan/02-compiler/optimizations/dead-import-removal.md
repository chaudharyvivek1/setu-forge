# Dead import removal

**Doc ID:** OPT-021 | **Type:** optimisation | **Owner:** [opt-dead-import-removal-agent](../../05-agents/opt-dead-import-removal-agent.md)

> Drops imports whose items are never used.

| At a glance | |
|---|---|
| Kind | module |
| Correctness risk | None. |
| Owner agent | [opt-dead-import-removal-agent](../../05-agents/opt-dead-import-removal-agent.md) |

## What it does

Drops imports whose items are never used.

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
- Previous: [Effect handler inlining](effect-handler-inline.md)
- Next: [JSON shape specialisation](json-shape-specialise.md)
