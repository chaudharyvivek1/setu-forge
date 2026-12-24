# std.ffi

**Doc ID:** STD-048 | **Type:** standard library | **Owner:** [std-ffi-agent](../05-agents/std-ffi-agent.md)

> Foreign function interface helpers and type marshalling.

| At a glance | |
|---|---|
| Effects | none |
| Error type | FfiError |
| Owner agent | [std-ffi-agent](../05-agents/std-ffi-agent.md) |

## Purpose

Foreign function interface helpers and type marshalling.

## Key API

```setu
c_string, foreign, unsafe
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | FfiError |
| Complexity | Marshalling is O(n) in the value size. |

## Notes

Every FFI block is audited and listed by a lint.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [mock](mock.md)
- Next: [wasm](wasm.md)
