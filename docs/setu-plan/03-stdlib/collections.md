# std.collections

**Doc ID:** STD-002 | **Type:** standard library | **Owner:** [std-collections-agent](../05-agents/std-collections-agent.md)

> List, map, set, queue and deque with their complexity guarantees.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-collections-agent](../05-agents/std-collections-agent.md) |

## Purpose

List, map, set, queue and deque with their complexity guarantees.

## Key API

```setu
list, map, set, queue, deque
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | list push is amortised O(1); map get is O(1) average, O(n) worst. |

## Notes

Every operation states its complexity in the doc comment.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [core](core.md)
- Next: [string](string.md)
