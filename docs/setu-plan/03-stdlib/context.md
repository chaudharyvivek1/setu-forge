# std.context

**Doc ID:** STD-056 | **Type:** standard library | **Owner:** [std-context-agent](../05-agents/std-context-agent.md)

> Context packing, hashing and budget trimming.

| At a glance | |
|---|---|
| Effects | none |
| Error type | ContextError |
| Owner agent | [std-context-agent](../05-agents/std-context-agent.md) |

## Purpose

Context packing, hashing and budget trimming.

## Key API

```setu
Pack, hash, trim, rank
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | ContextError |
| Complexity | hash is O(n) in the pack size; trim is O(n log n) in the item count. |

## Notes

A pack hash makes a model call cacheable.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [prompt](prompt.md)
- Next: [memory](memory.md)
