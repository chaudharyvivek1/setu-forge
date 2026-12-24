# std.money

**Doc ID:** STD-007 | **Type:** standard library | **Owner:** [std-money-agent](../05-agents/std-money-agent.md)

> Money amounts with a currency, exact decimal arithmetic.

| At a glance | |
|---|---|
| Effects | none |
| Error type | CurrencyMismatch |
| Owner agent | [std-money-agent](../05-agents/std-money-agent.md) |

## Purpose

Money amounts with a currency, exact decimal arithmetic.

## Key API

```setu
Amount, Currency, add, mul, format
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | CurrencyMismatch |
| Complexity | add and mul are O(1) over decimal; format is O(1). |

## Notes

Never store money in a float; the linter flags it.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [num](num.md)
- Next: [json](json.md)
