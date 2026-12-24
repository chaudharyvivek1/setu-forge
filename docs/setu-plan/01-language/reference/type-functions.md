# Type-level functions

**Doc ID:** LANG-107 | **Type:** language reference | **Owner:** [lang-type-functions-agent](../../05-agents/lang-type-functions-agent.md)

> Type aliases with parameters act as functions on types and are expanded at compile time.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `type-functions` |
| Owner agent | [lang-type-functions-agent](../../05-agents/lang-type-functions-agent.md) |
| Corpus case | C-0107 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
type Pair[T] = (T, T)
```

## Meaning

Type aliases with parameters act as functions on types and are expanded at compile time.

## Rules

Type-level recursion is limited to 64 steps to keep diagnostics finite.

## Edge cases and pitfalls

- Type-level recursion is limited to 64 steps so that diagnostics stay finite.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Erased after type checking.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [quote and unquote](quote-unquote.md)
- Next: [Reflection](reflection.md)
