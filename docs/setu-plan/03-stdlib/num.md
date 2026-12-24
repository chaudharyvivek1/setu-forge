# std.num

**Doc ID:** STD-006 | **Type:** standard library | **Owner:** [std-num-agent](../05-agents/std-num-agent.md)

> Numeric traits and conversions between int, float and decimal.

| At a glance | |
|---|---|
| Effects | none |
| Error type | ParseError |
| Owner agent | [std-num-agent](../05-agents/std-num-agent.md) |

## Purpose

Numeric traits and conversions between int, float and decimal.

## Key API

```setu
Int, Float, Decimal, parse_int, parse_float
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | ParseError |
| Complexity | parse_* is O(n) in the digit count; decimal arithmetic is exact. |

## Notes

Decimal is the recommended type for money.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [math](math.md)
- Next: [money](money.md)
