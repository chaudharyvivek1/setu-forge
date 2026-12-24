# Result types

**Doc ID:** LANG-021 | **Type:** language reference | **Owner:** [lang-result-type-agent](../../05-agents/lang-result-type-agent.md)

> Result[T, E] carries a success value or a typed error.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `result-type` |
| Owner agent | [lang-result-type-agent](../../05-agents/lang-result-type-agent.md) |
| Corpus case | C-0021 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
fn read(p: string) -> Result[string, IoError]
```

## Meaning

Result[T, E] carries a success value or a typed error. Errors are values, not exceptions, inside Setu code.

## Rules

The error type is checked; a function that returns Result cannot be called without handling it.

## Edge cases and pitfalls

- A Result cannot be discarded silently: `let _ = f()` is a lint warning (W1027).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: a small Result class; Java: a Result record; JS: {ok, value} | {ok, error}.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Optional types](optional-type.md)
- Next: [Generic types](generic-type.md)
