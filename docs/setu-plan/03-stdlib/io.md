# std.io

**Doc ID:** STD-019 | **Type:** standard library | **Owner:** [std-io-agent](../05-agents/std-io-agent.md)

> Streams, readers, writers, buffering and file handles.

| At a glance | |
|---|---|
| Effects | io |
| Error type | IoError |
| Owner agent | [std-io-agent](../05-agents/std-io-agent.md) |

## Purpose

Streams, readers, writers, buffering and file handles.

## Key API

```setu
Reader, Writer, BufferedReader, copy
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io |
| Error type | IoError |
| Complexity | Buffered reader is O(1) per read; copy is O(n). |

## Notes

Every handle is closed by defer or by scope.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [path](path.md)
- Next: [os](os.md)
