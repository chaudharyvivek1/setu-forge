# Immutable let bindings

**Doc ID:** LANG-031 | **Type:** language reference | **Owner:** [lang-let-binding-agent](../../05-agents/lang-let-binding-agent.md)

> let introduces an immutable binding.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `let-binding` |
| Owner agent | [lang-let-binding-agent](../../05-agents/lang-let-binding-agent.md) |
| Corpus case | C-0031 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
let x = 10
```

## Meaning

let introduces an immutable binding. Rebinding the name is a compile error.

## Rules

Shadowing in an inner block is allowed and reported by a lint when it hides a used name.

## Edge cases and pitfalls

- Shadowing in an inner block is legal; it is a lint only when it hides a name that is still used.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS/TS: const; Python: plain assignment with a comment; Java: final; Rust: let.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Collection types](collection-types.md)
- Next: [Mutable bindings](mut-binding.md)
