# Never type

**Doc ID:** LANG-029 | **Type:** language reference | **Owner:** [lang-never-type-agent](../../05-agents/lang-never-type-agent.md)

> never is the type of an expression that does not return: panic, throw, or an infinite loop.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `never-type` |
| Owner agent | [lang-never-type-agent](../../05-agents/lang-never-type-agent.md) |
| Corpus case | C-0029 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
fn fail(msg: string) -> never { panic(msg) }
```

## Meaning

never is the type of an expression that does not return: panic, throw, or an infinite loop.

## Rules

A branch of type never is compatible with every other branch type.

## Edge cases and pitfalls

- A branch of type never is compatible with every type, so an accidental panic compiles.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: never; Python: NoReturn; Java: a generic throw helper; Rust: !.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Unit type](unit-type.md)
- Next: [Collection types](collection-types.md)
