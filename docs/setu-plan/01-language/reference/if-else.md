# if / else

**Doc ID:** LANG-043 | **Type:** language reference | **Owner:** [lang-if-else-agent](../../05-agents/lang-if-else-agent.md)

> The condition must be bool.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `if-else` |
| Owner agent | [lang-if-else-agent](../../05-agents/lang-if-else-agent.md) |
| Corpus case | C-0043 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
if x > 0 { pos() } else { neg() }
```

## Meaning

The condition must be bool. Braces are mandatory, so a missing brace is always a syntax error.

## Rules

else if chains are fine; a chain longer than five branches is a lint suggestion to use match.

## Edge cases and pitfalls

- Braces are mandatory, so a single-statement if is still two lines.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

All targets have a direct mapping.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Macro declarations](macro-decl.md)
- Next: [if as an expression](if-expression.md)
