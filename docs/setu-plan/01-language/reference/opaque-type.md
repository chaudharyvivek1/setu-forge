# Opaque types

**Doc ID:** LANG-024 | **Type:** language reference | **Owner:** [lang-opaque-type-agent](../../05-agents/lang-opaque-type-agent.md)

> An opaque type hides its representation outside its defining module.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `opaque-type` |
| Owner agent | [lang-opaque-type-agent](../../05-agents/lang-opaque-type-agent.md) |
| Corpus case | C-0024 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
opaque type Token = string
```

## Meaning

An opaque type hides its representation outside its defining module. Only the module may construct or read it.

## Rules

Opaque types are how Setu models handles such as file descriptors and connection pools safely.

## Edge cases and pitfalls

- Outside its module an opaque type can only be passed around; constructors must be exported explicitly.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: branded type; Python: NewType; Java: a wrapper record; Rust: newtype struct.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Type aliases](type-alias.md)
- Next: [Traits and interfaces](trait-interface.md)
