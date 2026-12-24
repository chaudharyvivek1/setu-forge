# Module resolution

**Doc ID:** LANG-097 | **Type:** language reference | **Owner:** [lang-module-resolution-agent](../../05-agents/lang-module-resolution-agent.md)

> A module path maps to a file under src/, with one module per file and one package per directory tree.

| At a glance | |
|---|---|
| Group | modules |
| Reference id | `module-resolution` |
| Owner agent | [lang-module-resolution-agent](../../05-agents/lang-module-resolution-agent.md) |
| Corpus case | C-0097 |
| Grammar | [packages.md](../grammar/packages.md) |

## Syntax

```setu
import billing.invoice          // resolves to src/billing/invoice.setu
```

## Meaning

A module path maps to a file under src/, with one module per file and one package per directory tree.

## Rules

Resolution is deterministic: the same import always names the same file, in every target.

## Edge cases and pitfalls

- Resolution is deterministic: the same import names the same file on every target.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Rewritten to the target's module system by the import rewriter.

## Diagnostics

Related codes: [E3005](../../02-compiler/diagnostics/E3005.md), [E3006](../../02-compiler/diagnostics/E3006.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Package manifest](package-manifest.md)
- Next: [Version constraints](version-constraints.md)
