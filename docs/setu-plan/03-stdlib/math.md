# std.math

**Doc ID:** STD-005 | **Type:** standard library | **Owner:** [std-math-agent](../05-agents/std-math-agent.md)

> Integer and float maths, rounding, powers, statistics helpers.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-math-agent](../05-agents/std-math-agent.md) |

## Purpose

Integer and float maths, rounding, powers, statistics helpers.

## Key API

```setu
abs, min, max, floor, ceil, round, mean, median
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | All functions are O(1); statistics helpers are O(n). |

## Notes

Float functions document their NaN behaviour.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [text](text.md)
- Next: [num](num.md)
