# Derive

**Doc ID:** LANG-105 | **Type:** language reference | **Owner:** [lang-derive-agent](../../05-agents/lang-derive-agent.md)

> derive generates the listed trait implementations from the type's fields.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `derive` |
| Owner agent | [lang-derive-agent](../../05-agents/lang-derive-agent.md) |
| Corpus case | C-0105 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
@derive(Eq, Hash, Json)
struct User { id: string, name: string }
```

## Meaning

derive generates the listed trait implementations from the type's fields.

## Rules

A derived impl is visible in the docs and can be overridden by writing it by hand.

## Edge cases and pitfalls

- A derived impl can be overridden by writing it by hand; the hand-written one wins.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Expanded before type checking into ordinary impl blocks.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Compile-time evaluation](comptime.md)
- Next: [quote and unquote](quote-unquote.md)
