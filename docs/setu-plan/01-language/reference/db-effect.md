# Database effect

**Doc ID:** LANG-092 | **Type:** language reference | **Owner:** [lang-db-effect-agent](../../05-agents/lang-db-effect-agent.md)

> db covers database access through a declared connection.

| At a glance | |
|---|---|
| Group | effects |
| Reference id | `db-effect` |
| Owner agent | [lang-db-effect-agent](../../05-agents/lang-db-effect-agent.md) |
| Corpus case | C-0092 |
| Grammar | [effects.md](../grammar/effects.md) |

## Syntax

```setu
fn users() -> Result[list[User], DbError] effect [db]
```

## Meaning

db covers database access through a declared connection. The connection type is a parameter.

## Rules

Queries are typed by the schema checker when the schema file is present in the workspace.

## Edge cases and pitfalls

- A query is parameterised; a string-built SQL statement is a lint error.
- The rule holds for every target: a target that cannot express it fails with an E8xxx code, never by changing behaviour.
- A program that uses this construct incorrectly is rejected before any code is generated.

## Lowering to targets

Lowered to a prepared statement call on the target's driver.

## Diagnostics

Related codes: [E5001](../../02-compiler/diagnostics/E5001.md), [E5002](../../02-compiler/diagnostics/E5002.md).

## Acceptance checks

- The corpus case above compiles and runs on every stable target.
- The example in the Syntax block is part of the doc-example test (T-007 family).
- The pitfalls line above has a corpus case that reproduces it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Filesystem effect](fs-effect.md)
- Next: [Randomness effect](random-effect.md)
