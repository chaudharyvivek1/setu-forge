# std.llm

**Doc ID:** STD-054 | **Type:** standard library | **Owner:** [std-llm-agent](../05-agents/std-llm-agent.md)

> Model call helpers with schema validation and repair.

| At a glance | |
|---|---|
| Effects | net, async |
| Error type | ModelError |
| Owner agent | [std-llm-agent](../05-agents/std-llm-agent.md) |

## Purpose

Model call helpers with schema validation and repair.

## Key API

```setu
call, validate, repair, cost
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | net, async |
| Error type | ModelError |
| Complexity | One call is O(1) plus the model latency and tokens. |

## Notes

Every call reports its token cost to the trace.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [agent](agent.md)
- Next: [prompt](prompt.md)
