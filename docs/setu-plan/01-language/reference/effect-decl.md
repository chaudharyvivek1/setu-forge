# Effect declarations

**Doc ID:** LANG-086 | **Type:** language reference | **Owner:** [lang-effect-decl-agent](../../05-agents/lang-effect-decl-agent.md)

> An effect declares a set of operations a function may perform.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `effect-decl` |
| Owner agent | [lang-effect-decl-agent](../../05-agents/lang-effect-decl-agent.md) |
| Corpus case | C-0086 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
effect Net { fn get(url: string) -> Result[bytes, NetError] }
```

## Meaning

An effect declares a set of operations a function may perform. Effects are part of a function's type.

## Rules

A function may only call effect operations it declares, directly or through its callees.

## Edge cases and pitfalls

- A function may only call effect operations it declares, directly or through a callee.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Effects are erased in codegen; they are enforced by the type checker.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Actors](actor.md)
- Next: [Pure and impure functions](purity.md)
