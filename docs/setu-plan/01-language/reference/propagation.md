# Error propagation with ?

**Doc ID:** LANG-068 | **Type:** language reference | **Owner:** [lang-propagation-agent](../../05-agents/lang-propagation-agent.md)

> The ? operator returns early with the error when the value is Err, and unwraps the Ok value otherwise.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `propagation` |
| Owner agent | [lang-propagation-agent](../../05-agents/lang-propagation-agent.md) |
| Corpus case | C-0068 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
fn load(p: string) -> Result[Config, AppError] {
  let text = read(p)?
  parse(text)
}
```

## Meaning

The ? operator returns early with the error when the value is Err, and unwraps the Ok value otherwise.

## Rules

The error types must convert into the caller's error type through a declared From impl.

## Edge cases and pitfalls

- The ? operator needs a From impl to convert the error into the caller's error type (E4023).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to an early return; no exceptions are used in generated Python or Java.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [panic and abort](panic.md)
- Next: [Error type hierarchy](error-types.md)
