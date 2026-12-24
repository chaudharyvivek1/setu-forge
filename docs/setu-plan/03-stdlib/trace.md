# std.trace

**Doc ID:** STD-034 | **Type:** standard library | **Owner:** [std-trace-agent](../05-agents/std-trace-agent.md)

> Spans, trace ids and context propagation.

| At a glance | |
|---|---|
| Effects | io |
| Error type | none |
| Owner agent | [std-trace-agent](../05-agents/std-trace-agent.md) |

## Purpose

Spans, trace ids and context propagation.

## Key API

```setu
span, TraceId, current, record
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io |
| Error type | none |
| Complexity | span is O(1); record is O(1) plus the sink. |

## Notes

The trace id joins agent runs to tool calls.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [metrics](metrics.md)
- Next: [error](error.md)
