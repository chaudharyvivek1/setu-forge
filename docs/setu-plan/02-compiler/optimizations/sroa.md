# Scalar replacement of aggregates

**Doc ID:** OPT-017 | **Type:** optimisation | **Owner:** [opt-sroa-agent](../../05-agents/opt-sroa-agent.md)

> Splits a struct into its fields when the struct never escapes.

| At a glance | |
|---|---|
| Kind | memory |
| Correctness risk | Aliasing must be proven. |
| Owner agent | [opt-sroa-agent](../../05-agents/opt-sroa-agent.md) |

## What it does

Splits a struct into its fields when the struct never escapes.

## Correctness risk

Aliasing must be proven.

## Guard rail

- The pass runs only on instructions it can prove pure; purity comes from the effect checker, not from a guess.
- The corpus is compiled with the pass on and off and the two outputs are compared.

## Acceptance checks

- A unit test for the case it should rewrite and the case it must not.
- A property test that the observable behaviour is unchanged.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Enum tag specialisation](tag-specialisation.md)
- Next: [Memoise pure functions](memoise-pure.md)
