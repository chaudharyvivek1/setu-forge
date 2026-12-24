# Enum and sum types

**Doc ID:** LANG-018 | **Type:** language reference | **Owner:** [lang-enum-type-agent](../../05-agents/lang-enum-type-agent.md)

> Enums are tagged unions: each case may carry a payload.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `enum-type` |
| Owner agent | [lang-enum-type-agent](../../05-agents/lang-enum-type-agent.md) |
| Corpus case | C-0018 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
enum Shape { Circle(r: float), Rect(w: float, h: float) }
```

## Meaning

Enums are tagged unions: each case may carry a payload. Every match on an enum must be exhaustive.

## Rules

Adding a case is a breaking change; the compiler lists every match that needs updating.

## Edge cases and pitfalls

- Adding a case is a breaking change: every match that is now incomplete is reported.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: discriminated union; Python: frozen dataclasses plus tag; Java: sealed interface; Rust: enum; Go: interface plus tag.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Struct types](struct-type.md)
- Next: [Union types](union-type.md)
