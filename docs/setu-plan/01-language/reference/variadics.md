# Variadic parameters

**Doc ID:** LANG-059 | **Type:** language reference | **Owner:** [lang-variadics-agent](../../05-agents/lang-variadics-agent.md)

> A variadic parameter collects the remaining arguments into a list.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `variadics` |
| Owner agent | [lang-variadics-agent](../../05-agents/lang-variadics-agent.md) |
| Corpus case | C-0059 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
fn log(fmt: string, args: ...any) -> unit
```

## Meaning

A variadic parameter collects the remaining arguments into a list.

## Rules

Only the last parameter may be variadic and the element type must be named.

## Edge cases and pitfalls

- Only the last parameter may be variadic, and its element type must be named.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: rest parameter; Python: *args; Java: varargs; Go: slice parameter.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Named arguments](named-args.md)
- Next: [Overloading](overloading.md)
