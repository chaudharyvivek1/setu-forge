# Template strings

**Doc ID:** LANG-004 | **Type:** language reference | **Owner:** [lang-template-string-agent](../../05-agents/lang-template-string-agent.md)

> A string literal may embed expressions inside braces; the expression is type-checked.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `template-string` |
| Owner agent | [lang-template-string-agent](../../05-agents/lang-template-string-agent.md) |
| Corpus case | C-0004 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let msg = "total: {inv.total} ({inv.lines.len()} lines)"
```

## Meaning

A string literal may embed expressions inside braces; the expression is type-checked.

## Rules

Expressions inside braces must be displayable; otherwise the compiler asks for an explicit formatter.

## Edge cases and pitfalls

- An interpolated expression is type-checked; a non-displayable type needs an explicit formatter.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered per target as described for string-literal.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [String literals](string-literal.md)
- Next: [Raw strings](raw-string.md)
