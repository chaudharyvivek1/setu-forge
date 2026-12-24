# Conditional compilation

**Doc ID:** LANG-101 | **Type:** language reference | **Owner:** [lang-conditional-compilation-agent](../../05-agents/lang-conditional-compilation-agent.md)

> when selects code by target, OS, architecture or a named feature flag.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `conditional-compilation` |
| Owner agent | [lang-conditional-compilation-agent](../../05-agents/lang-conditional-compilation-agent.md) |
| Corpus case | C-0101 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
when target == "js" { import js.dom as dom }
```

## Meaning

when selects code by target, OS, architecture or a named feature flag.

## Rules

Both branches are parsed and type-checked, so a typo in an inactive branch is still reported.

## Edge cases and pitfalls

- Both branches are parsed and type-checked, so a typo in the dead branch is still reported.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

The dead branch is removed before lowering.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Build scripts](build-script.md)
- Next: [The prelude](prelude.md)
