# Diagnostic annotations

**Doc ID:** LANG-073 | **Type:** language reference | **Owner:** [lang-diagnostic-annotation-agent](../../05-agents/lang-diagnostic-annotation-agent.md)

> A diagnostic annotation attaches a compiler diagnostic to a specific source location.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `diagnostic-annotation` |
| Owner agent | [lang-diagnostic-annotation-agent](../../05-agents/lang-diagnostic-annotation-agent.md) |
| Corpus case | C-0073 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
@diagnostic(code: "E4102", message: "use parse_int")
let _ = ...
```

## Meaning

A diagnostic annotation attaches a compiler diagnostic to a specific source location.

## Rules

Used by library authors to point users at the right fix when an API is misused.

## Edge cases and pitfalls

- A diagnostic annotation is a lint rule for users, not a way to silence a real error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Emitted as a lint rule in the IDE protocol; erased in codegen.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Checked exceptions at the boundary](checked-boundary.md)
- Next: [spawn](spawn.md)
