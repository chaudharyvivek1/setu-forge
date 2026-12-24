# std.postgres

**Doc ID:** STD-029 | **Type:** standard library | **Owner:** [std-postgres-agent](../05-agents/std-postgres-agent.md)

> PostgreSQL driver with connection pooling.

| At a glance | |
|---|---|
| Effects | db, net, async |
| Error type | PgError |
| Owner agent | [std-postgres-agent](../05-agents/std-postgres-agent.md) |

## Purpose

PostgreSQL driver with connection pooling.

## Key API

```setu
connect, pool, query, copy
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | db, net, async |
| Error type | PgError |
| Complexity | Pool checkout is O(1) when a connection is idle. |

## Notes

Pool size is a manifest setting, not a code literal.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [sqlite](sqlite.md)
- Next: [redis](redis.md)
