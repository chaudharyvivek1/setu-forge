# for loops

**Doc ID:** LANG-046 | **Type:** language reference | **Owner:** [lang-for-loop-agent](../../05-agents/lang-for-loop-agent.md)

> for iterates any Iterable.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `for-loop` |
| Owner agent | [lang-for-loop-agent](../../05-agents/lang-for-loop-agent.md) |
| Corpus case | C-0046 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
for item in items { total += item.price }
```

## Meaning

for iterates any Iterable. The loop variable is immutable inside the body.

## Rules

Iterating a map yields (key, value) pairs in insertion order.

## Edge cases and pitfalls

- The loop variable is immutable inside the body; use the index or a new binding to change it.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: for..of; Python: for; Java: for-each; Go: range; Rust: for.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [match expressions](match-expression.md)
- Next: [while loops](while-loop.md)
