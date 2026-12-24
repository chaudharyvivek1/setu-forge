# List literals

**Doc ID:** LANG-008 | **Type:** language reference | **Owner:** [lang-list-literal-agent](../../05-agents/lang-list-literal-agent.md)

> Lists are ordered, growable and homogeneous.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `list-literal` |
| Owner agent | [lang-list-literal-agent](../../05-agents/lang-list-literal-agent.md) |
| Corpus case | C-0008 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let xs = [1, 2, 3]   let empty: list[int] = []
```

## Meaning

Lists are ordered, growable and homogeneous. The element type is inferred from the first element or the annotation.

## Rules

Spread syntax ...other copies elements; it is O(n) and visible in the cost model.

## Edge cases and pitfalls

- An empty list literal needs an element type: `let xs: list[int] = []`.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: Array; Python: list; Java: ArrayList; Go: slice; Rust: Vec.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Null and Option](null-literal.md)
- Next: [Map literals](map-literal.md)
