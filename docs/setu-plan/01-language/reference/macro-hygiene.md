# Macro hygiene

**Doc ID:** LANG-110 | **Type:** language reference | **Owner:** [lang-macro-hygiene-agent](../../05-agents/lang-macro-hygiene-agent.md)

> Temporaries introduced by a macro are renamed to avoid clashing with the caller's names.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `macro-hygiene` |
| Owner agent | [lang-macro-hygiene-agent](../../05-agents/lang-macro-hygiene-agent.md) |
| Corpus case | C-0110 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
macro swap(a, b) { ... }   // gensym for temporaries
```

## Meaning

Temporaries introduced by a macro are renamed to avoid clashing with the caller's names.

## Rules

Hygiene failures are reported with both the definition site and the use site.

## Edge cases and pitfalls

- A hygiene failure reports both the definition site and the use site.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Enforced by renaming in the expansion pass.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Codegen attributes](codegen-attributes.md)
- Next: [Lint directives](lint-directives.md)
