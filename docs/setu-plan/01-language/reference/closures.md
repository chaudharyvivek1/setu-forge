# Closures

**Doc ID:** LANG-056 | **Type:** language reference | **Owner:** [lang-closures-agent](../../05-agents/lang-closures-agent.md)

> A closure captures its environment by value; mut capture needs an explicit capture clause.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `closures` |
| Owner agent | [lang-closures-agent](../../05-agents/lang-closures-agent.md) |
| Corpus case | C-0056 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
let add = fn(a: int) => fn(b: int) => a + b
```

## Meaning

A closure captures its environment by value; mut capture needs an explicit capture clause.

## Rules

A closure that escapes its function cannot capture a local mut binding by reference.

## Edge cases and pitfalls

- A closure that escapes its function cannot capture a local mut binding by reference.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: arrow function; Python: lambda; Java: lambda; Rust: closure with move.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Comprehensions](comprehension.md)
- Next: [Default arguments](default-args.md)
