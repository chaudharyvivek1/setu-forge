# std.redis

**Doc ID:** STD-030 | **Type:** standard library | **Owner:** [std-redis-agent](../05-agents/std-redis-agent.md)

> Redis client for cache and queues.

| At a glance | |
|---|---|
| Effects | net, async |
| Error type | RedisError |
| Owner agent | [std-redis-agent](../05-agents/std-redis-agent.md) |

## Purpose

Redis client for cache and queues.

## Key API

```setu
Client, get, set, del, publish, subscribe
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | net, async |
| Error type | RedisError |
| Complexity | Every command is one round trip; pipelining is O(n) in the batch. |

## Notes

Serialisation is typed; raw byte keys are allowed.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [postgres](postgres.md)
- Next: [cache](cache.md)
