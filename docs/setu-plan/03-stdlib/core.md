# std.core

**Doc ID:** STD-001 | **Type:** standard library | **Owner:** [std-core-agent](../05-agents/std-core-agent.md)

> Preloaded types and traits: Option, Result, Iterable, Display, Eq, Ord.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-core-agent](../05-agents/std-core-agent.md) |

## Purpose

Preloaded types and traits: Option, Result, Iterable, Display, Eq, Ord.

## Key API

```setu
Option, Result, Iterable, Display, Eq, Ord, Ordering
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | All operations are O(1) except Display and Eq on collections. |

## Notes

Auto-imported through the prelude.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Next: [collections](collections.md)
