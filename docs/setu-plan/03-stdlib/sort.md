# std.sort

**Doc ID:** STD-037 | **Type:** standard library | **Owner:** [std-sort-agent](../05-agents/std-sort-agent.md)

> Stable sorting and searching on lists and slices.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-sort-agent](../05-agents/std-sort-agent.md) |

## Purpose

Stable sorting and searching on lists and slices.

## Key API

```setu
sort, sort_by, binary_search, is_sorted
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | sort is O(n log n) and stable; binary_search is O(log n). |

## Notes

Sort is stable; sort_by is stable and allocates.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [iter](iter.md)
- Next: [hash](hash.md)
