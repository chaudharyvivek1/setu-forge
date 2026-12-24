# std.time

**Doc ID:** STD-041 | **Type:** standard library | **Owner:** [std-time-agent](../05-agents/std-time-agent.md)

> Sleep, timers and the virtual clock used in tests.

| At a glance | |
|---|---|
| Effects | time |
| Error type | none |
| Owner agent | [std-time-agent](../05-agents/std-time-agent.md) |

## Purpose

Sleep, timers and the virtual clock used in tests.

## Key API

```setu
sleep, now, timer, VirtualClock
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | time |
| Error type | none |
| Complexity | sleep suspends; now is O(1); the virtual clock is O(1). |

## Notes

A test may install a virtual clock through the time handler.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [rand](rand.md)
- Next: [sync](sync.md)
