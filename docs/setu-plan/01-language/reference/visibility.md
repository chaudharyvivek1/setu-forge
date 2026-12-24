# Visibility modifiers

**Doc ID:** LANG-039 | **Type:** language reference | **Owner:** [lang-visibility-agent](../../05-agents/lang-visibility-agent.md)

> Items are module-private unless marked pub.

| At a glance | |
|---|---|
| Group | declarations |
| Reference id | `visibility` |
| Owner agent | [lang-visibility-agent](../../05-agents/lang-visibility-agent.md) |
| Corpus case | C-0039 |
| Grammar | [declarations.md](../grammar/declarations.md) |

## Syntax

```setu
pub fn total() -> int   fn helper() -> int
```

## Meaning

Items are module-private unless marked pub. pub(crate) exposes them to the current package only.

## Rules

Visibility is checked in name resolution and never at runtime.

## Edge cases and pitfalls

- pub(crate) exposes an item to the package only; an external user still cannot see it.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: export; Python: underscore convention plus __all__; Java: public; Go: capital letter.

## Diagnostics

Related codes: [E3003](../../02-compiler/diagnostics/E3003.md), [E3001](../../02-compiler/diagnostics/E3001.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Namespaces and qualified names](namespace.md)
- Next: [Attributes](attribute.md)
