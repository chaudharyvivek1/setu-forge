# std.os

**Doc ID:** STD-020 | **Type:** standard library | **Owner:** [std-os-agent](../05-agents/std-os-agent.md)

> Process environment, arguments, exit codes and signals.

| At a glance | |
|---|---|
| Effects | io, os |
| Error type | OsError |
| Owner agent | [std-os-agent](../05-agents/std-os-agent.md) |

## Purpose

Process environment, arguments, exit codes and signals.

## Key API

```setu
args, env, exit, cwd, platform
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io, os |
| Error type | OsError |
| Complexity | args and env are O(n) in the count; exit never returns. |

## Notes

env read is an effect; env write is denied by default.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [io](io.md)
- Next: [process](process.md)
