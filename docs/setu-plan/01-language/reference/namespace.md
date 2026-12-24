# Namespaces and qualified names

**Doc ID:** LANG-038 | **Type:** language reference | **Owner:** [lang-namespace-agent](../../05-agents/lang-namespace-agent.md)

> Names are qualified by module path with dots.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `namespace` |
| Owner agent | [lang-namespace-agent](../../05-agents/lang-namespace-agent.md) |
| Corpus case | C-0038 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
std.http.Client   billing.invoice.total
```

## Meaning

Names are qualified by module path with dots. A qualified name always resolves to the same item.

## Rules

Two modules may declare the same name; the compiler keeps them distinct until an import renames one.

## Edge cases and pitfalls

- Two modules may declare the same name; qualifying it with the module path always resolves the ambiguity.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to per-target module paths with the naming rules in 04-backends/naming.md.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Imports and exports](import-export.md)
- Next: [Visibility modifiers](visibility.md)
