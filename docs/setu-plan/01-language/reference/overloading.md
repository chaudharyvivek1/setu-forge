# Overloading

**Doc ID:** LANG-060 | **Type:** language reference | **Owner:** [lang-overloading-agent](../../05-agents/lang-overloading-agent.md)

> Overloads are resolved by argument count and type at compile time.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `overloading` |
| Owner agent | [lang-overloading-agent](../../05-agents/lang-overloading-agent.md) |
| Corpus case | C-0060 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
fn parse(s: string) -> int
fn parse(s: string, base: int) -> int
```

## Meaning

Overloads are resolved by argument count and type at compile time. Ambiguous calls are errors.

## Rules

Overloads that differ only in return type are not allowed.

## Edge cases and pitfalls

- Overloads that differ only in return type are not allowed; the call would be ambiguous.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Java: native; TS: overload signatures; Python: dispatch helper; Go: distinct names.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Variadic parameters](variadics.md)
- Next: [Higher-order functions](higher-order.md)
