# Primitive types

**Doc ID:** LANG-015 | **Type:** language reference | **Owner:** [lang-primitive-types-agent](../../05-agents/lang-primitive-types-agent.md)

> The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `primitive-types` |
| Owner agent | [lang-primitive-types-agent](../../05-agents/lang-primitive-types-agent.md) |
| Corpus case | C-0015 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
int  float  string  bool  bytes  unit
```

## Meaning

The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit.

## Rules

No implicit widening exists. int to float needs float(x); the conversion is explicit and total.

## Edge cases and pitfalls

- int is 64-bit on every target; a wider value needs bigint and a target that has it.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Mapped to the nearest native type per target with the widths in 04-backends/types-matrix.md.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Pipe operator](pipe-operator.md)
- Next: [Local type inference](type-inference.md)
