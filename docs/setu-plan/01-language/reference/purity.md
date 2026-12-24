# Pure and impure functions

**Doc ID:** LANG-087 | **Type:** language reference | **Owner:** [lang-purity-agent](../../05-agents/lang-purity-agent.md)

> A pure function has no effects and returns the same result for the same arguments.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `purity` |
| Owner agent | [lang-purity-agent](../../05-agents/lang-purity-agent.md) |
| Corpus case | C-0087 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
pure fn add(a: int, b: int) -> int { a + b }
```

## Meaning

A pure function has no effects and returns the same result for the same arguments.

## Rules

Pure functions may be cached and reordered by the optimiser; impure ones may not.

## Edge cases and pitfalls

- A pure function may not read the clock or a random number; both are effects.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

No runtime marker; the optimiser uses purity for CSE and hoisting.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Effect declarations](effect-decl.md)
- Next: [IO effect](io-effect.md)
