# Type parameter bounds

**Doc ID:** LANG-026 | **Type:** language reference | **Owner:** [lang-type-parameters-agent](../../05-agents/lang-type-parameters-agent.md)

> A bound restricts the type parameter to types that implement the named trait.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `type-parameters` |
| Owner agent | [lang-type-parameters-agent](../../05-agents/lang-type-parameters-agent.md) |
| Corpus case | C-0026 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
fn sort[T: Ord](xs: list[T]) -> list[T]
```

## Meaning

A bound restricts the type parameter to types that implement the named trait.

## Rules

Bounds are checked at the definition, not at the call site, so error messages stay short.

## Edge cases and pitfalls

- A bound is checked at the definition, so a missing impl is reported on the impl, not the call.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Java: extends clause; Rust: trait bound; TS: constraint; Go: type set.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Traits and interfaces](trait-interface.md)
- Next: [Type narrowing](type-narrowing.md)
