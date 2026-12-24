# Effect handlers

**Doc ID:** LANG-095 | **Type:** language reference | **Owner:** [lang-effect-handlers-agent](../../05-agents/lang-effect-handlers-agent.md)

> handle installs an implementation for the effects named in the block.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `effect-handlers` |
| Owner agent | [lang-effect-handlers-agent](../../05-agents/lang-effect-handlers-agent.md) |
| Corpus case | C-0095 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
handle net with FakeNet() { fetch(url) }
```

## Meaning

handle installs an implementation for the effects named in the block.

## Rules

Handlers nest; the innermost handler wins for each operation.

## Edge cases and pitfalls

- Handlers nest; the innermost handler wins for each operation, which can surprise a test.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to dependency injection at the call site.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Time effect](time-effect.md)
- Next: [Package manifest](package-manifest.md)
