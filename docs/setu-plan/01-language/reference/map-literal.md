# Map literals

**Doc ID:** LANG-009 | **Type:** language reference | **Owner:** [lang-map-literal-agent](../../05-agents/lang-map-literal-agent.md)

> Maps are insertion-ordered key to value tables with typed keys and values.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `map-literal` |
| Owner agent | [lang-map-literal-agent](../../05-agents/lang-map-literal-agent.md) |
| Corpus case | C-0009 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let m = {"a": 1, "b": 2}
```

## Meaning

Maps are insertion-ordered key to value tables with typed keys and values.

## Rules

Keys must be hashable; a list key is a compile error. Iteration order is guaranteed to match insertion.

## Edge cases and pitfalls

- A list key is rejected at compile time: keys must be hashable.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: Map (not object); Python: dict; Java: LinkedHashMap; Go: map plus ordered wrapper.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [List literals](list-literal.md)
- Next: [Set literals](set-literal.md)
