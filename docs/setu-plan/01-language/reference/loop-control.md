# break and continue

**Doc ID:** LANG-048 | **Type:** language reference | **Owner:** [lang-loop-control-agent](../../05-agents/lang-loop-control-agent.md)

> break leaves the innermost loop; continue skips to the next iteration.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `loop-control` |
| Owner agent | [lang-loop-control-agent](../../05-agents/lang-loop-control-agent.md) |
| Corpus case | C-0048 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
for x in xs { if x < 0 { continue } if x > 10 { break } }
```

## Meaning

break leaves the innermost loop; continue skips to the next iteration.

## Rules

A break outside a loop is a syntax error, reported with the nearest enclosing function as context.

## Edge cases and pitfalls

- break leaves the innermost loop only; use a label to leave an outer one.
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
- Previous: [while loops](while-loop.md)
- Next: [Labelled loops](labelled-break.md)
