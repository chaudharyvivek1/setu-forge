# std.metrics

**Doc ID:** STD-033 | **Type:** standard library | **Owner:** [std-metrics-agent](../05-agents/std-metrics-agent.md)

> Counters, gauges and histograms for the runtime.

| At a glance | |
|---|---|
| Effects | io |
| Error type | none |
| Owner agent | [std-metrics-agent](../05-agents/std-metrics-agent.md) |

## Purpose

Counters, gauges and histograms for the runtime.

## Key API

```setu
counter, gauge, histogram, expose
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io |
| Error type | none |
| Complexity | counter and gauge are O(1); histogram observe is O(1). |

## Notes

Metric names are checked for the project prefix.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [log](log.md)
- Next: [trace](trace.md)
