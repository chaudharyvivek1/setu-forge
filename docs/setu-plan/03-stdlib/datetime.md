# std.datetime

**Doc ID:** STD-013 | **Type:** standard library | **Owner:** [std-datetime-agent](../05-agents/std-datetime-agent.md)

> Instants, durations, time zones and calendar arithmetic.

| At a glance | |
|---|---|
| Effects | time |
| Error type | DateError |
| Owner agent | [std-datetime-agent](../05-agents/std-datetime-agent.md) |

## Purpose

Instants, durations, time zones and calendar arithmetic.

## Key API

```setu
Instant, Duration, Date, TimeZone
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | time |
| Error type | DateError |
| Complexity | All arithmetic is O(1); time zone lookup is O(1) after load. |

## Notes

All instants are UTC; formatting applies a zone explicitly.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [regex](regex.md)
- Next: [uuid](uuid.md)
