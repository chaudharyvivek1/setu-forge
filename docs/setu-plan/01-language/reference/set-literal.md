# Set literals

**Doc ID:** LANG-010 | **Type:** language reference | **Owner:** [lang-set-literal-agent](../../05-agents/lang-set-literal-agent.md)

> Sets are unordered collections of hashable values with O(1) membership test.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `set-literal` |
| Owner agent | [lang-set-literal-agent](../../05-agents/lang-set-literal-agent.md) |
| Corpus case | C-0010 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let s = #{1, 2, 3}
```

## Meaning

Sets are unordered collections of hashable values with O(1) membership test.

## Rules

Set equality is by value; a set of floats is a lint warning because of NaN.

## Edge cases and pitfalls

- A set of floats is a lint warning because NaN breaks membership.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: Set; Python: set; Java: HashSet; Go: map[T]struct{}.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Map literals](map-literal.md)
- Next: [Tuple literals](tuple-literal.md)
