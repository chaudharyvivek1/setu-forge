# std.uuid

**Doc ID:** STD-014 | **Type:** standard library | **Owner:** [std-uuid-agent](../05-agents/std-uuid-agent.md)

> UUID v4 and v7 generation and parsing.

| At a glance | |
|---|---|
| Effects | random |
| Error type | ParseError |
| Owner agent | [std-uuid-agent](../05-agents/std-uuid-agent.md) |

## Purpose

UUID v4 and v7 generation and parsing.

## Key API

```setu
new_v4, new_v7, parse
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | random |
| Error type | ParseError |
| Complexity | v4 and v7 generation are O(1). |

## Notes

v7 is monotonic and preferred for database keys.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [datetime](datetime.md)
- Next: [crypto](crypto.md)
