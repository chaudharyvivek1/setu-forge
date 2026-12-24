# IO effect

**Doc ID:** LANG-088 | **Type:** language reference | **Owner:** [lang-io-effect-agent](../../05-agents/lang-io-effect-agent.md)

> io covers console and file descriptor access.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `io-effect` |
| Owner agent | [lang-io-effect-agent](../../05-agents/lang-io-effect-agent.md) |
| Corpus case | C-0088 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn print_ln(s: string) -> unit effect [io]
```

## Meaning

io covers console and file descriptor access. Every function that prints declares io.

## Rules

Tests may supply a fake io handler; the handler type is part of the effect declaration.

## Edge cases and pitfalls

- io covers console and descriptors: a function that prints must declare it.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to direct calls; the effect annotation is documentation and a checker input.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Pure and impure functions](purity.md)
- Next: [Async effect](async-effect.md)
