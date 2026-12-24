# std.glob

**Doc ID:** STD-061 | **Type:** standard library | **Owner:** [std-glob-agent](../05-agents/std-glob-agent.md)

> Glob pattern matching for file selection.

| At a glance | |
|---|---|
| Effects | none |
| Error type | GlobError |
| Owner agent | [std-glob-agent](../05-agents/std-glob-agent.md) |

## Purpose

Glob pattern matching for file selection.

## Key API

```setu
glob, match, walk
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | GlobError |
| Complexity | match is O(n) in the path length; walk is O(files). |

## Notes

Patterns are validated at compile time when literal.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [diff](diff.md)
- Next: [semver](semver.md)
