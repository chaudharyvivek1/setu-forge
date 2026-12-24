# Randomness effect

**Doc ID:** LANG-093 | **Type:** language reference | **Owner:** [lang-random-effect-agent](../../05-agents/lang-random-effect-agent.md)

> random covers random number generation.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `random-effect` |
| Owner agent | [lang-random-effect-agent](../../05-agents/lang-random-effect-agent.md) |
| Corpus case | C-0093 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn roll() -> int effect [random]
```

## Meaning

random covers random number generation. Tests replace it with a seeded handler.

## Rules

A pure function may not call random; determinism is part of the purity contract.

## Edge cases and pitfalls

- A pure function may not call random: determinism is part of the purity contract.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Seeded PRNG injected through the effect handler.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Database effect](db-effect.md)
- Next: [Time effect](time-effect.md)
