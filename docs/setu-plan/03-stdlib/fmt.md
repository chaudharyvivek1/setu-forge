# std.fmt

**Doc ID:** STD-039 | **Type:** standard library | **Owner:** [std-fmt-agent](../05-agents/std-fmt-agent.md)

> Formatting, padding and number rendering.

| At a glance | |
|---|---|
| Effects | none |
| Error type | FormatError |
| Owner agent | [std-fmt-agent](../05-agents/std-fmt-agent.md) |

## Purpose

Formatting, padding and number rendering.

## Key API

```setu
format, pad, join, number
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | FormatError |
| Complexity | format is O(n) in the argument count and text length. |

## Notes

Format strings are checked at compile time for arity.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [hash](hash.md)
- Next: [rand](rand.md)
