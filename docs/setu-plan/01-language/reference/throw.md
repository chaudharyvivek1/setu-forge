# Throw and panic

**Doc ID:** LANG-051 | **Type:** language reference | **Owner:** [lang-throw-agent](../../05-agents/lang-throw-agent.md)

> throw raises a typed error inside a function declared throws E.

| At a glance | |
|---|---|
| Group | control-flow |
| Reference id | `throw` |
| Owner agent | [lang-throw-agent](../../05-agents/lang-throw-agent.md) |
| Corpus case | C-0051 |
| Grammar | [statements.md](../grammar/statements.md) |

## Syntax

```setu
throw AppError.NotFound(id)
```

## Meaning

throw raises a typed error inside a function declared throws E. It is the only way to leave a function abnormally.

## Rules

panic aborts the process and is reserved for invariant violations that cannot be handled.

## Edge cases and pitfalls

- throw is only allowed in a function declared throws E; Result is the normal path.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Java: throw; Python: raise; JS: throw; Rust: panic for panic, Err for throw.

## Diagnostics

Related codes: [E2005](../../02-compiler/diagnostics/E2005.md), [E4013](../../02-compiler/diagnostics/E4013.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Return](return.md)
- Next: [try and catch](try-catch.md)
