# std.db

**Doc ID:** STD-026 | **Type:** standard library | **Owner:** [std-db-agent](../05-agents/std-db-agent.md)

> Database connections, transactions and typed queries.

| At a glance | |
|---|---|
| Effects | db, async |
| Error type | DbError |
| Owner agent | [std-db-agent](../05-agents/std-db-agent.md) |

## Purpose

Database connections, transactions and typed queries.

## Key API

```setu
Conn, query, exec, Transaction
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | db, async |
| Error type | DbError |
| Complexity | query is O(rows); exec is O(1) plus the write. |

## Notes

Queries are parameterised; string-built SQL is a lint error.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [ws](ws.md)
- Next: [sql](sql.md)
