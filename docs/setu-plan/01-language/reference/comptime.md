# Compile-time evaluation

**Doc ID:** LANG-104 | **Type:** language reference | **Owner:** [lang-comptime-agent](../../05-agents/lang-comptime-agent.md)

> comptime marks a function that the compiler may evaluate during compilation.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `comptime` |
| Owner agent | [lang-comptime-agent](../../05-agents/lang-comptime-agent.md) |
| Corpus case | C-0104 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
comptime fn fib(n: int) -> int { ... }
const F = comptime fib(10)
```

## Meaning

comptime marks a function that the compiler may evaluate during compilation.

## Rules

A comptime function may not use an effect. Non-terminating comptime code hits a step limit.

## Edge cases and pitfalls

- A comptime function may not use an effect, and a non-terminating one hits the step limit.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Evaluated in the compiler; the result is inlined as a constant.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Capability declaration](capabilities.md)
- Next: [Derive](derive.md)
