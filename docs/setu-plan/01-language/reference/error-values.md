# Error values

**Doc ID:** LANG-066 | **Type:** language reference | **Owner:** [lang-error-values-agent](../../05-agents/lang-error-values-agent.md)

> Errors are returned as Result values.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `error-values` |
| Owner agent | [lang-error-values-agent](../../05-agents/lang-error-values-agent.md) |
| Corpus case | C-0066 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
fn parse(s: string) -> Result[int, ParseError]
```

## Meaning

Errors are returned as Result values. The error type is part of the signature and is checked by callers.

## Rules

An error type must be a struct or enum; a bare string error type is a lint error.

## Edge cases and pitfalls

- An error type must be a struct or an enum; a bare string error type is a lint error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: Result dataclass; Java: Result record; JS: tagged object.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Generators](generators.md)
- Next: [panic and abort](panic.md)
