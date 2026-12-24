# Checked exceptions at the boundary

**Doc ID:** LANG-072 | **Type:** language reference | **Owner:** [lang-checked-boundary-agent](../../05-agents/lang-checked-boundary-agent.md)

> A function marked throws E may throw E.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `checked-boundary` |
| Owner agent | [lang-checked-boundary-agent](../../05-agents/lang-checked-boundary-agent.md) |
| Corpus case | C-0072 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
throws IoError fn read_file(p: string) -> string
```

## Meaning

A function marked throws E may throw E. Callers must handle or declare it.

## Rules

The compiler converts between Result and throws at the boundary so both styles interoperate.

## Edge cases and pitfalls

- throws E only exists at the boundary; inside Setu, the value is a Result.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Java: throws clause; Python/JS: no checked exceptions, so a Result wrapper is generated.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Contracts](contracts.md)
- Next: [Diagnostic annotations](diagnostic-annotation.md)
