# std.prop

**Doc ID:** STD-046 | **Type:** standard library | **Owner:** [std-prop-agent](../05-agents/std-prop-agent.md)

> Property-based testing and shrinking.

| At a glance | |
|---|---|
| Effects | random |
| Error type | PropFailure |
| Owner agent | [std-prop-agent](../05-agents/std-prop-agent.md) |

## Purpose

Property-based testing and shrinking.

## Key API

```setu
for_all, gen, shrink, seed
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | random |
| Error type | PropFailure |
| Complexity | for_all runs the requested count; shrinking is O(log n) steps. |

## Notes

A failing case is saved with its seed for replay.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [test](test.md)
- Next: [mock](mock.md)
