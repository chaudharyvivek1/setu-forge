# std.hash

**Doc ID:** STD-038 | **Type:** standard library | **Owner:** [std-hash-agent](../05-agents/std-hash-agent.md)

> Hash functions and hashable trait for user types.

| At a glance | |
|---|---|
| Effects | none |
| Error type | none |
| Owner agent | [std-hash-agent](../05-agents/std-hash-agent.md) |

## Purpose

Hash functions and hashable trait for user types.

## Key API

```setu
Hash, hash_bytes, default_hash
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | none |
| Complexity | hash_bytes is O(n) in the input length. |

## Notes

Deriving Hash requires all fields to be hashable.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [sort](sort.md)
- Next: [fmt](fmt.md)
