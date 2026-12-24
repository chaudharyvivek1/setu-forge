# Tuple literals

**Doc ID:** LANG-011 | **Type:** language reference | **Owner:** [lang-tuple-literal-agent](../../05-agents/lang-tuple-literal-agent.md)

> Tuples are fixed-length, heterogeneous product types with positional access only.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `tuple-literal` |
| Owner agent | [lang-tuple-literal-agent](../../05-agents/lang-tuple-literal-agent.md) |
| Corpus case | C-0011 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let pair = (1, "one")   let (n, word) = pair
```

## Meaning

Tuples are fixed-length, heterogeneous product types with positional access only.

## Rules

Tuples are not serialisable by default; use a struct when the value crosses a process boundary.

## Edge cases and pitfalls

- A tuple cannot cross a process boundary without being converted to a struct.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: array or a frozen object; Python: tuple; Java: record; Rust: tuple.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Set literals](set-literal.md)
- Next: [Range literals](range-literal.md)
