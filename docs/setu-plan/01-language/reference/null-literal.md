# Null and Option

**Doc ID:** LANG-007 | **Type:** language reference | **Owner:** [lang-null-literal-agent](../../05-agents/lang-null-literal-agent.md)

> Setu has no untyped null.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `null-literal` |
| Owner agent | [lang-null-literal-agent](../../05-agents/lang-null-literal-agent.md) |
| Corpus case | C-0007 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let maybe: int? = none   let some: int? = 5
```

## Meaning

Setu has no untyped null. Absence is Option[T], written T?, and must be unwrapped with match or ?.

## Rules

null exists only at the FFI boundary and is converted to Option at the edge.

## Edge cases and pitfalls

- none is typed; `let x = none` has no type until an annotation appears (E4012).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: null; Python: None; Java: Optional<T>; Rust: Option<T>; Go: pointer with nil check.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Boolean literals](bool-literal.md)
- Next: [List literals](list-literal.md)
