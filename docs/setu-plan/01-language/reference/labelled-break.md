# Labelled loops

**Doc ID:** LANG-049 | **Type:** language reference | **Owner:** [lang-labelled-break-agent](../../05-agents/lang-labelled-break-agent.md)

> A label names a loop so an inner loop can break or continue the outer one.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `labelled-break` |
| Owner agent | [lang-labelled-break-agent](../../05-agents/lang-labelled-break-agent.md) |
| Corpus case | C-0049 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
outer: for i in 0..n { for j in 0..m { break outer } }
```

## Meaning

A label names a loop so an inner loop can break or continue the outer one.

## Rules

Labels are lexical and never escape their block; a duplicate label in the same block is an error.

## Edge cases and pitfalls

- Labels are lexical: a label declared in a sibling block is not visible.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: labels; Python: a flag variable; Java: labels; Go: labels; Rust: 'label.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [break and continue](loop-control.md)
- Next: [Return](return.md)
