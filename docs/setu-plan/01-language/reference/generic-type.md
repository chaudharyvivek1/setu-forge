# Generic types

**Doc ID:** LANG-022 | **Type:** language reference | **Owner:** [lang-generic-type-agent](../../05-agents/lang-generic-type-agent.md)

> Type parameters are declared in brackets after the name and are always explicit at call sites when ambiguous.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `generic-type` |
| Owner agent | [lang-generic-type-agent](../../05-agents/lang-generic-type-agent.md) |
| Corpus case | C-0022 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
struct Box[T] { value: T }
fn first[T](xs: list[T]) -> T?
```

## Meaning

Type parameters are declared in brackets after the name and are always explicit at call sites when ambiguous.

## Rules

Generics are monomorphised per target: Java uses erasure with a wrapper, Go uses generics, JS erases.

## Edge cases and pitfalls

- A generic that instantiates itself with no progress hits the depth bound (E4024).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Monomorphisation happens in lowering; the IR keeps the type arguments for diagnostics.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Result types](result-type.md)
- Next: [Type aliases](type-alias.md)
