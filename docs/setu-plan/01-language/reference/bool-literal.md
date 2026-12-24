# Boolean literals

**Doc ID:** LANG-006 | **Type:** language reference | **Owner:** [lang-bool-literal-agent](../../05-agents/lang-bool-literal-agent.md)

> true and false are the only boolean values.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `bool-literal` |
| Owner agent | [lang-bool-literal-agent](../../05-agents/lang-bool-literal-agent.md) |
| Corpus case | C-0006 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let ok = true   let bad = false
```

## Meaning

true and false are the only boolean values. No truthiness coercion exists.

## Rules

Conditions in if, while and and/or require bool; an int is an error, not a conversion.

## Edge cases and pitfalls

- There is no truthiness: if 1 is an error, not true.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

All targets map to their native boolean.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Raw strings](raw-string.md)
- Next: [Null and Option](null-literal.md)
