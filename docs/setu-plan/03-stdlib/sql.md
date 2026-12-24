# std.sql

**Doc ID:** STD-027 | **Type:** standard library | **Owner:** [std-sql-agent](../05-agents/std-sql-agent.md)

> SQL builder and typed result mapping.

| At a glance | |
|---|---|
| Effects | none |
| Error type | SqlError |
| Owner agent | [std-sql-agent](../05-agents/std-sql-agent.md) |

## Purpose

SQL builder and typed result mapping.

## Key API

```setu
select, insert, update, delete, schema
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | SqlError |
| Complexity | Building a statement is O(n) in the number of clauses. |

## Notes

The builder produces parameterised statements only.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [db](db.md)
- Next: [sqlite](sqlite.md)
