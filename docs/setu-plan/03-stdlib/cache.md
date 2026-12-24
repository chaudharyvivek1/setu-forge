# std.cache

**Doc ID:** STD-031 | **Type:** standard library | **Owner:** [std-cache-agent](../05-agents/std-cache-agent.md)

> In-process and shared caches with TTL and eviction.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-cache-agent](../05-agents/std-cache-agent.md) |

## Purpose

In-process and shared caches with TTL and eviction.

## Key API

```setu
Cache, get_or_insert, invalidate, stats
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | get is O(1); get_or_insert is O(1) plus the loader. |

## Notes

Every cache exposes its hit rate for the cost report.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [redis](redis.md)
- Next: [log](log.md)
