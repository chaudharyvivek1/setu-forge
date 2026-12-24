# Codegen attributes

**Doc ID:** LANG-109 | **Type:** language reference | **Owner:** [lang-codegen-attributes-agent](../../05-agents/lang-codegen-attributes-agent.md)

> Codegen attributes influence the emitted code without changing semantics.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `codegen-attributes` |
| Owner agent | [lang-codegen-attributes-agent](../../05-agents/lang-codegen-attributes-agent.md) |
| Corpus case | C-0109 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
@backend(js: "import {x} from 'y'")
@rename("camelCase")
```

## Meaning

Codegen attributes influence the emitted code without changing semantics.

## Rules

They are the escape hatch for name clashes with a target library; every use is listed by a lint.

## Edge cases and pitfalls

- A @backend attribute is target-specific: it is ignored by other backends and listed by a lint.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Consumed by the lowering pass for the named target only.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Reflection](reflection.md)
- Next: [Macro hygiene](macro-hygiene.md)
