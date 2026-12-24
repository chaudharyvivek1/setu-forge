# Attributes

**Doc ID:** LANG-040 | **Type:** language reference | **Owner:** [lang-attribute-agent](../../05-agents/lang-attribute-agent.md)

> Attributes attach metadata to a declaration.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `attribute` |
| Owner agent | [lang-attribute-agent](../../05-agents/lang-attribute-agent.md) |
| Corpus case | C-0040 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
@derive(Eq, Hash, Json)
struct User { id: string }
```

## Meaning

Attributes attach metadata to a declaration. They are read by the compiler or by a registered plugin.

## Rules

An unknown attribute is an error. The full list is in reference/attributes.md.

## Edge cases and pitfalls

- An unknown attribute is an error, so a typo cannot silently disable a feature.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Emitted as decorators or annotations where the target has them; otherwise erased.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Visibility modifiers](visibility.md)
- Next: [Extern declarations](extern-decl.md)
