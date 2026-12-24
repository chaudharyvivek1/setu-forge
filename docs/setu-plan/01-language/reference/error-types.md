# Error type hierarchy

**Doc ID:** LANG-069 | **Type:** language reference | **Owner:** [lang-error-types-agent](../../05-agents/lang-error-types-agent.md)

> Error types compose through an enum.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `error-types` |
| Owner agent | [lang-error-types-agent](../../05-agents/lang-error-types-agent.md) |
| Corpus case | C-0069 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
enum AppError { Io(IoError), Parse(ParseError), NotFound(string) }
```

## Meaning

Error types compose through an enum. A From impl converts a lower-level error into the app error.

## Rules

Error types should be closed enums; an open hierarchy defeats exhaustiveness checking.

## Edge cases and pitfalls

- An open error hierarchy defeats exhaustiveness; keep the error enum closed.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Mapped to exception subclasses only at the FFI boundary.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Error propagation with ?](propagation.md)
- Next: [Assertions](assertions.md)
