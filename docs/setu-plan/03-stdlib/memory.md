# std.memory

**Doc ID:** STD-057 | **Type:** standard library | **Owner:** [std-memory-agent](../05-agents/std-memory-agent.md)

> Typed memory stores with retrieval helpers.

| At a glance | |
|---|---|
| Effects | fs, async |
| Error type | StoreError |
| Owner agent | [std-memory-agent](../05-agents/std-memory-agent.md) |

## Purpose

Typed memory stores with retrieval helpers.

## Key API

```setu
Store, remember, recall, search
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | fs, async |
| Error type | StoreError |
| Complexity | remember is O(1) plus the write; search is O(n) in the store. |

## Notes

Writes are logged for replay.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [context](context.md)
- Next: [eval](eval.md)
