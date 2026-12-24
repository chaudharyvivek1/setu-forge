# quote and unquote

**Doc ID:** LANG-106 | **Type:** language reference | **Owner:** [lang-quote-unquote-agent](../../05-agents/lang-quote-unquote-agent.md)

> quote builds a syntax tree; $ splices a value or a tree into it at expansion time.

| At a glance | |
|---|---|
| Group | metaprogramming |
| Reference id | `quote-unquote` |
| Owner agent | [lang-quote-unquote-agent](../../05-agents/lang-quote-unquote-agent.md) |
| Corpus case | C-0106 |
| Grammar | [macros.md](../grammar/macros.md) |

## Syntax

```setu
quote { fn $name($args) { $body } }
```

## Meaning

quote builds a syntax tree; $ splices a value or a tree into it at expansion time.

## Rules

Hygiene is enforced: a name introduced by a macro cannot capture a name at the call site.

## Edge cases and pitfalls

- Hygiene renames temporaries, so a macro cannot capture a caller's variable name.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Expanded in the front end; nothing reaches a backend.

## Diagnostics

Related codes: [E3024](../../02-compiler/diagnostics/E3024.md), [E3025](../../02-compiler/diagnostics/E3025.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Derive](derive.md)
- Next: [Type-level functions](type-functions.md)
