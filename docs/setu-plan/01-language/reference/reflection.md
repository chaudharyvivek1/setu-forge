# Reflection

**Doc ID:** LANG-108 | **Type:** language reference | **Owner:** [lang-reflection-agent](../../05-agents/lang-reflection-agent.md)

> Reflection exposes field names and types of a struct at compile time and, for derived traits, at runtime.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `reflection` |
| Owner agent | [lang-reflection-agent](../../05-agents/lang-reflection-agent.md) |
| Corpus case | C-0108 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
for field in fields_of(User) { ... }
```

## Meaning

Reflection exposes field names and types of a struct at compile time and, for derived traits, at runtime.

## Rules

Reflection on an opaque type is a compile error.

## Edge cases and pitfalls

- Reflection on an opaque type is a compile error; the representation is hidden on purpose.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Compile-time reflection is unrolled; runtime reflection uses the target's metadata where available.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Type-level functions](type-functions.md)
- Next: [Codegen attributes](codegen-attributes.md)
