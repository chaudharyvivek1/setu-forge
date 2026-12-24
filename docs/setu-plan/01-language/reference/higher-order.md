# Higher-order functions

**Doc ID:** LANG-061 | **Type:** language reference | **Owner:** [lang-higher-order-agent](../../05-agents/lang-higher-order-agent.md)

> Functions are values.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `higher-order` |
| Owner agent | [lang-higher-order-agent](../../05-agents/lang-higher-order-agent.md) |
| Corpus case | C-0061 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
xs |> filter(is_positive) |> map(double)
```

## Meaning

Functions are values. A function type is written fn(T) -> U.

## Rules

Passing a method needs a closure or a partial application, never an unbound method reference.

## Edge cases and pitfalls

- A method passed as a value needs a closure; an unbound method reference does not exist.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

All targets support function values; Java uses functional interfaces.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Overloading](overloading.md)
- Next: [Recursion and tail calls](recursion.md)
