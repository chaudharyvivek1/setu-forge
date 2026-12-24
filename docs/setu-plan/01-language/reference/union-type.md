# Union types

**Doc ID:** LANG-019 | **Type:** language reference | **Owner:** [lang-union-type-agent](../../05-agents/lang-union-type-agent.md)

> A union is an untagged choice.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `union-type` |
| Owner agent | [lang-union-type-agent](../../05-agents/lang-union-type-agent.md) |
| Corpus case | C-0019 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
type Id = int | string
```

## Meaning

A union is an untagged choice. The compiler tracks which members are possible and narrows on is-checks.

## Rules

Untagged unions cannot carry different payload shapes; use an enum for that.

## Edge cases and pitfalls

- An untagged union cannot carry different payload shapes; use an enum.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: union; Python: Union; Java: sealed interface; Rust: enum; Go: any with a type switch.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Enum and sum types](enum-type.md)
- Next: [Optional types](optional-type.md)
