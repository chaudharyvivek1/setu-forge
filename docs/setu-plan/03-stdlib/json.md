# std.json

**Doc ID:** STD-008 | **Type:** standard library | **Owner:** [std-json-agent](../05-agents/std-json-agent.md)

> JSON parse and serialise with a typed schema mapping.

| At a glance | |
|---|---|
| Effects | none |
| Error type | JsonError |
| Owner agent | [std-json-agent](../05-agents/std-json-agent.md) |

## Purpose

JSON parse and serialise with a typed schema mapping.

## Key API

```setu
parse, stringify, to[T], from[T]
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | JsonError |
| Complexity | parse is O(n); stringify is O(n) and allocates the output buffer. |

## Notes

Parse errors carry line and column.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [money](money.md)
- Next: [toml](toml.md)
