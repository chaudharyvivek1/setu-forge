# Unit type

**Doc ID:** LANG-028 | **Type:** language reference | **Owner:** [lang-unit-type-agent](../../05-agents/lang-unit-type-agent.md)

> unit is the type of an expression with no value.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `unit-type` |
| Owner agent | [lang-unit-type-agent](../../05-agents/lang-unit-type-agent.md) |
| Corpus case | C-0028 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
fn log(msg: string) -> unit { }
```

## Meaning

unit is the type of an expression with no value. It is the return type of functions that only act.

## Rules

A function whose last expression is not unit cannot be declared unit; the mismatch is an error.

## Edge cases and pitfalls

- A function whose last expression is a value cannot be declared unit; the mismatch is E4003.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: undefined; Python: None; Java: void; Go: no return; Rust: ().

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Type narrowing](type-narrowing.md)
- Next: [Never type](never-type.md)
