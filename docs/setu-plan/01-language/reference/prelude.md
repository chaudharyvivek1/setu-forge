# The prelude

**Doc ID:** LANG-102 | **Type:** language reference | **Owner:** [lang-prelude-agent](../../05-agents/lang-prelude-agent.md)

> A small prelude is imported into every module.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `prelude` |
| Owner agent | [lang-prelude-agent](../../05-agents/lang-prelude-agent.md) |
| Corpus case | C-0102 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
// auto-imported: Option, Result, list, map, print, panic, assert
```

## Meaning

A small prelude is imported into every module. It contains the core types and the basic functions.

## Rules

The prelude is versioned with the compiler; a project may replace it explicitly.

## Edge cases and pitfalls

- The prelude is versioned with the compiler; replacing an item twice is E7016.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Emitted as explicit imports in the generated code.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Conditional compilation](conditional-compilation.md)
- Next: [Capability declaration](capabilities.md)
