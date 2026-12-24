# Inline functions

**Doc ID:** LANG-063 | **Type:** language reference | **Owner:** [lang-inline-agent](../../05-agents/lang-inline-agent.md)

> inline requests inlining at the call site.

| At a glance | |
|---|---|
| Group | functions |
| Reference id | `inline` |
| Owner agent | [lang-inline-agent](../../05-agents/lang-inline-agent.md) |
| Corpus case | C-0063 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
@inline fn clamp(x: int, lo: int, hi: int) -> int
```

## Meaning

inline requests inlining at the call site. The compiler may still refuse and reports why.

## Rules

Inlining is the main tool for zero-cost abstraction on targets without monomorphisation.

## Edge cases and pitfalls

- The inliner may refuse an @inline and reports why (E8022 when the target refuses it).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Honoured in the IR optimiser; the attribute is erased in codegen.

## Diagnostics

Related codes: [E4005](../../02-compiler/diagnostics/E4005.md), [E4004](../../02-compiler/diagnostics/E4004.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Recursion and tail calls](recursion.md)
- Next: [Async functions](async-fn.md)
