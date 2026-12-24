# std.net

**Doc ID:** STD-022 | **Type:** standard library | **Owner:** [std-net-agent](../05-agents/std-net-agent.md)

> TCP, UDP and DNS access behind the net effect.

| At a glance | |
|---|---|
| Effects | net |
| Error type | NetError |
| Owner agent | [std-net-agent](../05-agents/std-net-agent.md) |

## Purpose

TCP, UDP and DNS access behind the net effect.

## Key API

```setu
TcpStream, TcpListener, resolve
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | net |
| Error type | NetError |
| Complexity | connect is O(1) plus the network; resolve is O(1) after cache. |

## Notes

All operations return Result and take a timeout.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [process](process.md)
- Next: [http](http.md)
