# std.diff

**Doc ID:** STD-060 | **Type:** standard library | **Owner:** [std-diff-agent](../05-agents/std-diff-agent.md)

> Text and AST diffing for patches.

| At a glance | |
|---|---|
| Effects | none |
| Error type | DiffError |
| Owner agent | [std-diff-agent](../05-agents/std-diff-agent.md) |

## Purpose

Text and AST diffing for patches.

## Key API

```setu
diff, patch, apply
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | DiffError |
| Complexity | diff is O(n) in the text size; the AST diff is O(nodes). |

## Notes

The AST diff is what the agent patch review uses.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [policy](policy.md)
- Next: [glob](glob.md)
