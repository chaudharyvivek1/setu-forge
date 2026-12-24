# panic and abort

**Doc ID:** LANG-067 | **Type:** language reference | **Owner:** [lang-panic-agent](../../05-agents/lang-panic-agent.md)

> panic stops the program.

| At a glance | |
|---|---|
| Group | errors |
| Reference id | `panic` |
| Owner agent | [lang-panic-agent](../../05-agents/lang-panic-agent.md) |
| Corpus case | C-0067 |
| Grammar | [error-handling.md](../grammar/error-handling.md) |

## Syntax

```setu
panic("index out of range")
```

## Meaning

panic stops the program. It is for invariant violations only and is recorded in the function's contract.

## Rules

A library function that panics must document the condition in its doc comment.

## Edge cases and pitfalls

- A public function that can panic must document the condition in its doc comment (W1026).
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Python: raise RuntimeError; JS: throw Error; Java: AssertionError; Rust: panic!.

## Diagnostics

Related codes: [E4022](../../02-compiler/diagnostics/E4022.md), [E4023](../../02-compiler/diagnostics/E4023.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Error values](error-values.md)
- Next: [Error propagation with ?](propagation.md)
