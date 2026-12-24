# Range literals

**Doc ID:** LANG-012 | **Type:** language reference | **Owner:** [lang-range-literal-agent](../../05-agents/lang-range-literal-agent.md)

> Ranges are half-open [start, end) by default and inclusive with ..=.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `range-literal` |
| Owner agent | [lang-range-literal-agent](../../05-agents/lang-range-literal-agent.md) |
| Corpus case | C-0012 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
for i in 0..10 { }   let slice = xs[2..5]
```

## Meaning

Ranges are half-open [start, end) by default and inclusive with ..=.

## Rules

A range with start > end is empty, never an error; the linter flags constant empty ranges.

## Edge cases and pitfalls

- 0..10 is half-open: it does not include 10. Use 0..=10 for inclusive.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: for loop; Python: range; Java: IntStream.range; Go: for i := start; i < end.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Tuple literals](tuple-literal.md)
- Next: [Operator precedence and associativity](operator-precedence.md)
