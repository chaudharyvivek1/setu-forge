# std.async

**Doc ID:** STD-043 | **Type:** standard library | **Owner:** [std-async-agent](../05-agents/std-async-agent.md)

> Futures, task groups, timeouts and cancellation.

| At a glance | |
|---|---|
| Effects | async |
| Error type | Cancelled |
| Owner agent | [std-async-agent](../05-agents/std-async-agent.md) |

## Purpose

Futures, task groups, timeouts and cancellation.

## Key API

```setu
Future, TaskGroup, timeout, CancelToken
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | async |
| Error type | Cancelled |
| Complexity | await is O(1) plus the awaited work; timeout is O(1). |

## Notes

Structured concurrency: a task never outlives its group.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [sync](sync.md)
- Next: [serde](serde.md)
