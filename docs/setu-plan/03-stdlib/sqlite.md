# std.sqlite

**Doc ID:** STD-028 | **Type:** standard library | **Owner:** [std-sqlite-agent](../05-agents/std-sqlite-agent.md)

> SQLite driver with an embedded engine for tests.

| At a glance | |
|---|---|
| Effects | db, fs |
| Error type | SqliteError |
| Owner agent | [std-sqlite-agent](../05-agents/std-sqlite-agent.md) |

## Purpose

SQLite driver with an embedded engine for tests.

## Key API

```setu
open, query, exec, migrate
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | db, fs |
| Error type | SqliteError |
| Complexity | open is O(1); query is O(rows); migrate is O(migrations). |

## Notes

The test driver runs in memory by default.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [sql](sql.md)
- Next: [postgres](postgres.md)
