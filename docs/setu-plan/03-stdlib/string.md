# std.string

**Doc ID:** STD-003 | **Type:** standard library | **Owner:** [std-string-agent](../05-agents/std-string-agent.md)

> UTF-8 string operations: split, join, trim, replace, find, format.

| At a glance | |
|---|---|
| Effects | none |
| Error type | ParseError |
| Owner agent | [std-string-agent](../05-agents/std-string-agent.md) |

## Purpose

UTF-8 string operations: split, join, trim, replace, find, format.

## Key API

```setu
split, join, trim, replace, find, format
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | ParseError |
| Complexity | split and replace allocate; slicing is O(1) on the slice view. |

## Notes

Indexing is by byte offset; grapheme helpers are in text.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [collections](collections.md)
- Next: [text](text.md)
