# std.fs

**Doc ID:** STD-017 | **Type:** standard library | **Owner:** [std-fs-agent](../05-agents/std-fs-agent.md)

> File and directory operations with path safety checks.

| At a glance | |
|---|---|
| Effects | fs |
| Error type | IoError |
| Owner agent | [std-fs-agent](../05-agents/std-fs-agent.md) |

## Purpose

File and directory operations with path safety checks.

## Key API

```setu
read, write, append, list, remove, stat, exists
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | fs |
| Error type | IoError |
| Complexity | read is O(n) in the file size; list is O(n) in the entry count. |

## Notes

Paths are confined to the sandbox root by the fs capability.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [encoding](encoding.md)
- Next: [path](path.md)
