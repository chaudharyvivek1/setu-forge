# Comprehensions

**Doc ID:** LANG-055 | **Type:** language reference | **Owner:** [lang-comprehension-agent](../../05-agents/lang-comprehension-agent.md)

> A comprehension builds a list, set or map from an iterable with an optional filter.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `comprehension` |
| Owner agent | [lang-comprehension-agent](../../05-agents/lang-comprehension-agent.md) |
| Corpus case | C-0055 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
let squares = [x * x for x in xs if x > 0]
```

## Meaning

A comprehension builds a list, set or map from an iterable with an optional filter.

## Rules

Two or more for clauses are allowed; the order is left to right, as written.

## Edge cases and pitfalls

- A comprehension with two for clauses runs left to right, as written, not in dependency order.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: Array.from with filter/map; Python: comprehension; Java: stream pipeline.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Guard clauses](guard-clause.md)
- Next: [Closures](closures.md)
