# std.url

**Doc ID:** STD-024 | **Type:** standard library | **Owner:** [std-url-agent](../05-agents/std-url-agent.md)

> URL parsing, building and query string handling.

| At a glance | |
|---|---|
| Effects | none |
| Error type | UrlError |
| Owner agent | [std-url-agent](../05-agents/std-url-agent.md) |

## Purpose

URL parsing, building and query string handling.

## Key API

```setu
Url, parse, query, join
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | UrlError |
| Complexity | parse and build are O(n) in the URL length. |

## Notes

Percent-encoding is handled automatically.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [http](http.md)
- Next: [ws](ws.md)
