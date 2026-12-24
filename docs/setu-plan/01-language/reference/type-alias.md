# Type aliases

**Doc ID:** LANG-023 | **Type:** language reference | **Owner:** [lang-type-alias-agent](../../05-agents/lang-type-alias-agent.md)

> Aliases name an existing type without creating a new one.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `type-alias` |
| Owner agent | [lang-type-alias-agent](../../05-agents/lang-type-alias-agent.md) |
| Corpus case | C-0023 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
type UserId = string
```

## Meaning

Aliases name an existing type without creating a new one. They improve error messages and documentation.

## Rules

An alias is not a distinct type: UserId and string are interchangeable after resolution.

## Edge cases and pitfalls

- An alias is not a new type: it gives no extra safety. Use opaque for that.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Erased in codegen; kept in generated doc comments.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Generic types](generic-type.md)
- Next: [Opaque types](opaque-type.md)
