# Imports and exports

**Doc ID:** LANG-037 | **Type:** language reference | **Owner:** [lang-import-export-agent](../../05-agents/lang-import-export-agent.md)

> Imports name the items they use.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `import-export` |
| Owner agent | [lang-import-export-agent](../../05-agents/lang-import-export-agent.md) |
| Corpus case | C-0037 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
import std/json { parse, stringify }
import billing.invoice as inv
```

## Meaning

Imports name the items they use. Wildcard imports are not allowed; an explicit list keeps the dependency graph exact.

## Rules

Every public item is exported by default unless marked private.

## Edge cases and pitfalls

- Wildcard imports do not exist, so a new import needs the exact item list.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS: named import; Python: from x import y; Java: import; Go: import.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Module declaration](module-decl.md)
- Next: [Namespaces and qualified names](namespace.md)
