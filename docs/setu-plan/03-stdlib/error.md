# std.error

**Doc ID:** STD-035 | **Type:** standard library | **Owner:** [std-error-agent](../05-agents/std-error-agent.md)

> Error types, conversion and formatting.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-error-agent](../05-agents/std-error-agent.md) |

## Purpose

Error types, conversion and formatting.

## Key API

```setu
AppError, From, to_text, chain
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | to_text is O(n) in the error chain length. |

## Notes

An error type is an enum; a bare string error is a lint error.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [trace](trace.md)
- Next: [iter](iter.md)
