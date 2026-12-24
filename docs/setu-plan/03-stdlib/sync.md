# std.sync

**Doc ID:** STD-042 | **Type:** standard library | **Owner:** [std-sync-agent](../05-agents/std-sync-agent.md)

> Mutex, channel, atomic, once, barrier.

| At a glance | |
|---|---|
| Effects | none |
| Error type | LockError |
| Owner agent | [std-sync-agent](../05-agents/std-sync-agent.md) |

## Purpose

Mutex, channel, atomic, once, barrier.

## Key API

```setu
Mutex, channel, atomic, Once, Barrier
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | LockError |
| Complexity | lock is O(1) uncontended; channel send blocks when full. |

## Notes

Every primitive documents its fairness and memory order.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [time](time.md)
- Next: [async](async.md)
