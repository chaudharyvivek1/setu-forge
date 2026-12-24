# Operator precedence and associativity

**Doc ID:** LANG-013 | **Type:** language reference | **Owner:** [lang-operator-precedence-agent](../../05-agents/lang-operator-precedence-agent.md)

> Precedence follows the table in grammar/operators.md: unary, then *, then +, then comparison, then and, then or.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `operator-precedence` |
| Owner agent | [lang-operator-precedence-agent](../../05-agents/lang-operator-precedence-agent.md) |
| Corpus case | C-0013 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let v = 1 + 2 * 3 == 7 and not false
```

## Meaning

Precedence follows the table in grammar/operators.md: unary, then *, then +, then comparison, then and, then or.

## Rules

There are no implicit numeric promotions; mixing int and float in one expression is a type error.

## Edge cases and pitfalls

- and binds tighter than or; a mixed expression needs parentheses for the reader.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Precedence is resolved in the parser, so every backend receives a fully parenthesised tree.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Range literals](range-literal.md)
- Next: [Pipe operator](pipe-operator.md)
