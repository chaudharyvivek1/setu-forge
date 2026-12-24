# Function declarations

**Doc ID:** LANG-034 | **Type:** language reference | **Owner:** [lang-function-decl-agent](../../05-agents/lang-function-decl-agent.md)

> Functions are declared with fn, typed parameters and an explicit return type.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `function-decl` |
| Owner agent | [lang-function-decl-agent](../../05-agents/lang-function-decl-agent.md) |
| Corpus case | C-0034 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
fn add(a: int, b: int) -> int { a + b }
```

## Meaning

Functions are declared with fn, typed parameters and an explicit return type. The body's last expression is the result.

## Rules

Every parameter needs a type. Return type inference exists only for local closures.

## Edge cases and pitfalls

- The last expression is the return value; a trailing semicolon discards it and changes the type to unit.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: function; Python: def; Java: static method; Go: func; Rust: fn.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Compile-time constants](const.md)
- Next: [Methods and self](method-decl.md)
