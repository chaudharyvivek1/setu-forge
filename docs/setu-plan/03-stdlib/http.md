# std.http

**Doc ID:** STD-023 | **Type:** standard library | **Owner:** [std-http-agent](../05-agents/std-http-agent.md)

> HTTP client and server with typed headers and bodies.

| At a glance | |
|---|---|
| Effects | net, async |
| Error type | HttpError |
| Owner agent | [std-http-agent](../05-agents/std-http-agent.md) |

## Purpose

HTTP client and server with typed headers and bodies.

## Key API

```setu
Client, get, post, Request, Response, Server
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | net, async |
| Error type | HttpError |
| Complexity | A request is O(body size); the server is O(1) per connection. |

## Notes

TLS is on by default; plain HTTP needs an explicit flag.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [net](net.md)
- Next: [url](url.md)
