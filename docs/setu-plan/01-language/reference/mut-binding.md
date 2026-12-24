# Mutable bindings

**Doc ID:** LANG-032 | **Type:** language reference | **Owner:** [lang-mut-binding-agent](../../05-agents/lang-mut-binding-agent.md)

> mut allows reassignment.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `mut-binding` |
| Owner agent | [lang-mut-binding-agent](../../05-agents/lang-mut-binding-agent.md) |
| Corpus case | C-0032 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
let mut count = 0
count += 1
```

## Meaning

mut allows reassignment. Mutation is visible in the type and in the generated documentation.

## Rules

Passing a mut binding to a function that takes an immutable parameter copies it in value targets.

## Edge cases and pitfalls

- A mut binding passed to an immutable parameter is copied on a value target: a silent cost, not a silent bug.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

JS/TS: let; Python: plain assignment; Java: non-final local; Rust: let mut.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Immutable let bindings](let-binding.md)
- Next: [Compile-time constants](const.md)
