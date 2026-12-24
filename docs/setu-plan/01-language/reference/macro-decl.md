# Macro declarations

**Doc ID:** LANG-042 | **Type:** language reference | **Owner:** [lang-macro-decl-agent](../../05-agents/lang-macro-decl-agent.md)

> Macros are hygienic, compile-time functions over syntax that return an expression.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `macro-decl` |
| Owner agent | [lang-macro-decl-agent](../../05-agents/lang-macro-decl-agent.md) |
| Corpus case | C-0042 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
macro assert_eq(a, b) { ... }
```

## Meaning

Macros are hygienic, compile-time functions over syntax that return an expression.

## Rules

A macro may not perform IO. It expands in the caller's module and inherits the caller's visibility.

## Edge cases and pitfalls

- A macro cannot perform IO, so it cannot read a file to generate code.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Expanded before type checking; no macro survives to a backend.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Extern declarations](extern-decl.md)
- Next: [if / else](if-else.md)
