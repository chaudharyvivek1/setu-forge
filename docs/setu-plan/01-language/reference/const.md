# Compile-time constants

**Doc ID:** LANG-033 | **Type:** language reference | **Owner:** [lang-const-agent](../../05-agents/lang-const-agent.md)

> const values are evaluated at compile time and must be pure.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `const` |
| Owner agent | [lang-const-agent](../../05-agents/lang-const-agent.md) |
| Corpus case | C-0033 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
const MAX_LINES: int = 500
```

## Meaning

const values are evaluated at compile time and must be pure. They are usable in array sizes and attributes.

## Rules

A const that calls an impure function is an error; use let for that.

## Edge cases and pitfalls

- A const that calls an impure function is an error; use let for anything that reads the world.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Inlined at every use; no runtime storage.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Mutable bindings](mut-binding.md)
- Next: [Function declarations](function-decl.md)
