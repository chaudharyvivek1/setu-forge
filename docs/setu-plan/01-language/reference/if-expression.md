# if as an expression

**Doc ID:** LANG-044 | **Type:** language reference | **Owner:** [lang-if-expression-agent](../../05-agents/lang-if-expression-agent.md)

> An if used as a value must have an else, and both branches must have the same type.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `if-expression` |
| Owner agent | [lang-if-expression-agent](../../05-agents/lang-if-expression-agent.md) |
| Corpus case | C-0044 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
let label = if n > 0 { "pos" } else { "neg" }
```

## Meaning

An if used as a value must have an else, and both branches must have the same type.

## Rules

The parser decides expression versus statement by whether a value is consumed.

## Edge cases and pitfalls

- An if used as a value needs an else, and both branches must have the same type.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: ternary; Python: conditional expression; Java: ternary; Rust: if expression.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [if / else](if-else.md)
- Next: [match expressions](match-expression.md)
