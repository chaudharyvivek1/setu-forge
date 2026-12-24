# match expressions

**Doc ID:** LANG-045 | **Type:** language reference | **Owner:** [lang-match-expression-agent](../../05-agents/lang-match-expression-agent.md)

> match is exhaustive: the compiler proves that every case is covered and rejects a missing one.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `match-expression` |
| Owner agent | [lang-match-expression-agent](../../05-agents/lang-match-expression-agent.md) |
| Corpus case | C-0045 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
match shape {
  Circle(r) => 3.14 * r * r
  Rect(w, h) => w * h
}
```

## Meaning

match is exhaustive: the compiler proves that every case is covered and rejects a missing one.

## Rules

A pattern may bind, destructure, test a literal or guard with if. Guards are checked for coverage too.

## Edge cases and pitfalls

- A guard is checked for coverage too: a guarded arm does not make a match exhaustive.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: switch with never check; Python: if/elif chain; Java: switch expression; Rust: match.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [if as an expression](if-expression.md)
- Next: [for loops](for-loop.md)
