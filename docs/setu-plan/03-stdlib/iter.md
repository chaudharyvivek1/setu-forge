# std.iter

**Doc ID:** STD-036 | **Type:** standard library | **Owner:** [std-iter-agent](../05-agents/std-iter-agent.md)

> Iterator adapters: map, filter, fold, zip, enumerate, take.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-iter-agent](../05-agents/std-iter-agent.md) |

## Purpose

Iterator adapters: map, filter, fold, zip, enumerate, take.

## Key API

```setu
map, filter, fold, zip, enumerate, take, skip
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | Adapters are lazy; each terminal call is O(n). |

## Notes

Adapters are lazy and fuse on the first terminal call.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [error](error.md)
- Next: [sort](sort.md)
