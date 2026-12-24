# Type narrowing

**Doc ID:** LANG-027 | **Type:** language reference | **Owner:** [lang-type-narrowing-agent](../../05-agents/lang-type-narrowing-agent.md)

> is and match narrow a union or optional to the matched member inside the branch.

| At a glance | |
|---|---|
| Group | types |
| Reference id | `type-narrowing` |
| Owner agent | [lang-type-narrowing-agent](../../05-agents/lang-type-narrowing-agent.md) |
| Corpus case | C-0027 |
| Grammar | [types.md](../grammar/types.md) |

## Syntax

```setu
if v is string { v.len() }   // v is string here
```

## Meaning

is and match narrow a union or optional to the matched member inside the branch.

## Rules

Narrowing never widens a mut binding; assigning a different member is an error until re-checked.

## Edge cases and pitfalls

- Narrowing ends at the end of the branch: a mut binding needs a fresh check after the block.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

TS: narrowing; Python: isinstance; Java: pattern matching instanceof; Rust: match.

## Diagnostics

Related codes: [E4001](../../02-compiler/diagnostics/E4001.md), [E4017](../../02-compiler/diagnostics/E4017.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Type parameter bounds](type-parameters.md)
- Next: [Unit type](unit-type.md)
