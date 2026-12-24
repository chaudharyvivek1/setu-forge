# Optional types

**Doc ID:** LANG-020 | **Type:** language reference | **Owner:** [lang-optional-type-agent](../../05-agents/lang-optional-type-agent.md)

> T? is sugar for Option[T].

| At a glance | |
|---|---|
| Group | types |
| Reference id | `optional-type` |
| Owner agent | [lang-optional-type-agent](../../05-agents/lang-optional-type-agent.md) |
| Corpus case | C-0020 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
let name: string? = none
let n = name ?? "anonymous"
```

## Meaning

T? is sugar for Option[T]. The ?? operator supplies a default; ? on a call propagates absence.

## Rules

Reading a field through an optional without ?? or match is a compile error, not a runtime null.

## Edge cases and pitfalls

- A field read through an optional without ?? or match is a compile error, not a runtime null.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: T | undefined; Python: Optional; Java: Optional; Rust: Option; Go: pointer plus ok flag.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Union types](union-type.md)
- Next: [Result types](result-type.md)
