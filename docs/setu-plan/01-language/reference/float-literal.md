# Float literals

**Doc ID:** LANG-002 | **Type:** language reference | **Owner:** [lang-float-literal-agent](../../05-agents/lang-float-literal-agent.md)

> Floats are IEEE-754 double precision.

| At a glance | |
|---|---|
| Group | literals |
| Reference id | `float-literal` |
| Owner agent | [lang-float-literal-agent](../../05-agents/lang-float-literal-agent.md) |
| Corpus case | C-0002 |
| Grammar | [lexical.md](../grammar/lexical.md) |

## Syntax

```setu
let rate = 3.14   let tiny = 1.5e-9
```

## Meaning

Floats are IEEE-754 double precision. A trailing dot is required to distinguish from int.

## Rules

Float equality uses an epsilon helper; == on floats is a lint warning.

## Edge cases and pitfalls

- Writing 1 for a float is a type error: the target type is int. Write 1.0.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS/TS: number; Python: float; Java: double; Go: float64; Rust: f64.

## Diagnostics

Related codes: [E1004](../../02-compiler/diagnostics/E1004.md), [E4016](../../02-compiler/diagnostics/E4016.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Integer literals](int-literal.md)
- Next: [String literals](string-literal.md)
