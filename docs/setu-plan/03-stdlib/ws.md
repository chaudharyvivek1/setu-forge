# std.ws

**Doc ID:** STD-025 | **Type:** standard library | **Owner:** [std-ws-agent](../05-agents/std-ws-agent.md)

> WebSocket client and server frames.

| At a glance | |
|---|---|
| Effects | net, async |
| Error type | WsError |
| Owner agent | [std-ws-agent](../05-agents/std-ws-agent.md) |

## Purpose

WebSocket client and server frames.

## Key API

```setu
connect, listen, send, recv
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | net, async |
| Error type | WsError |
| Complexity | send and recv are O(frame size). |

## Notes

Ping and pong are handled by the runtime.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [url](url.md)
- Next: [db](db.md)
