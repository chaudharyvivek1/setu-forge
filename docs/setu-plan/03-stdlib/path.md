# std.path

**Doc ID:** STD-018 | **Type:** standard library | **Owner:** [std-path-agent](../05-agents/std-path-agent.md)

> Cross-platform path parsing and joining.

| At a glance | |
|---|---|
| Effects | none |
| Error type | PathError |
| Owner agent | [std-path-agent](../05-agents/std-path-agent.md) |

## Purpose

Cross-platform path parsing and joining.

## Key API

```setu
Path, join, parent, name, extension, normalize
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | PathError |
| Complexity | join and normalize are O(n) in the path length. |

## Notes

No string concatenation for paths; use join.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [fs](fs.md)
- Next: [io](io.md)
