# std.encoding

**Doc ID:** STD-016 | **Type:** standard library | **Owner:** [std-encoding-agent](../05-agents/std-encoding-agent.md)

> Base64, hex, URL and percent encoding.

| At a glance | |
|---|---|
| Effects | none |
| Error type | DecodeError |
| Owner agent | [std-encoding-agent](../05-agents/std-encoding-agent.md) |

## Purpose

Base64, hex, URL and percent encoding.

## Key API

```setu
base64, hex, url_encode, percent_decode
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | DecodeError |
| Complexity | All codecs are O(n) in the input length. |

## Notes

Decode returns Result; invalid input is an Err, never a panic.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [crypto](crypto.md)
- Next: [fs](fs.md)
