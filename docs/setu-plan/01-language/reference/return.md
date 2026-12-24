# Return

**Doc ID:** LANG-050 | **Type:** language reference | **Owner:** [lang-return-agent](../../05-agents/lang-return-agent.md)

> return leaves the enclosing function.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `return` |
| Owner agent | [lang-return-agent](../../05-agents/lang-return-agent.md) |
| Corpus case | C-0050 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
fn f() -> int { return 1 }
```

## Meaning

return leaves the enclosing function. The value must match the declared return type.

## Rules

An explicit return at the end of a unit function is a lint warning.

## Edge cases and pitfalls

- An explicit return at the end of a unit function is a lint warning (W1010 family).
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
- Previous: [Labelled loops](labelled-break.md)
- Next: [Throw and panic](throw.md)
