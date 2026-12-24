# std.log

**Doc ID:** STD-032 | **Type:** standard library | **Owner:** [std-log-agent](../05-agents/std-log-agent.md)

> Structured logging with levels, fields and sinks.

| At a glance | |
|---|---|
| Effects | io |
| Error type | none |
| Owner agent | [std-log-agent](../05-agents/std-log-agent.md) |

## Purpose

Structured logging with levels, fields and sinks.

## Key API

```setu
Logger, info, warn, error, with_fields
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io |
| Error type | none |
| Complexity | info and error are O(1) plus the sink write. |

## Notes

Logging is an effect; tests capture it into the trace.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [cache](cache.md)
- Next: [metrics](metrics.md)
