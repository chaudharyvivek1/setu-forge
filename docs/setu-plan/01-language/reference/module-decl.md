# Module declaration

**Doc ID:** LANG-036 | **Type:** language reference | **Owner:** [lang-module-decl-agent](../../05-agents/lang-module-decl-agent.md)

> Every file starts with one module declaration that fixes its import path.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `module-decl` |
| Owner agent | [lang-module-decl-agent](../../05-agents/lang-module-decl-agent.md) |
| Corpus case | C-0036 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
module billing.invoice
```

## Meaning

Every file starts with one module declaration that fixes its import path.

## Rules

The module name must match the file path; a mismatch is an error, not a warning.

## Edge cases and pitfalls

- The module name must match the file path; a mismatch is E2029, not a warning.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: ES module; Python: module; Java: package; Go: package; Rust: mod.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Methods and self](method-decl.md)
- Next: [Imports and exports](import-export.md)
