# std.process

**Doc ID:** STD-021 | **Type:** standard library | **Owner:** [std-process-agent](../05-agents/std-process-agent.md)

> Spawning subprocesses with typed stdio and timeouts.

| At a glance | |
|---|---|
| Effects | process |
| Error type | ProcessError |
| Owner agent | [std-process-agent](../05-agents/std-process-agent.md) |

## Purpose

Spawning subprocesses with typed stdio and timeouts.

## Key API

```setu
Command, spawn, wait, stdout, stderr
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | process |
| Error type | ProcessError |
| Complexity | spawn is O(1); wait blocks until the child exits. |

## Notes

Shell interpolation is not allowed; arguments are a list.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [os](os.md)
- Next: [net](net.md)
