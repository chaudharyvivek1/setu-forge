# Assertions

**Doc ID:** LANG-070 | **Type:** language reference | **Owner:** [lang-assertions-agent](../../05-agents/lang-assertions-agent.md)

> assert checks a condition in debug builds and is removed in release builds unless @assert_always is set.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `assertions` |
| Owner agent | [lang-assertions-agent](../../05-agents/lang-assertions-agent.md) |
| Corpus case | C-0070 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
assert(x > 0, "x must be positive")
```

## Meaning

assert checks a condition in debug builds and is removed in release builds unless @assert_always is set.

## Rules

An assertion with a side effect is a compile error: the message expression must be pure.

## Edge cases and pitfalls

- An assertion message must be pure: a call with a side effect is a compile error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: assert; JS: a throw helper; Java: assert; Rust: debug_assert!.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Error type hierarchy](error-types.md)
- Next: [Contracts](contracts.md)
