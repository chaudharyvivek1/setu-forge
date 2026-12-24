# std.wasm

**Doc ID:** STD-049 | **Type:** standard library | **Owner:** [std-wasm-agent](../05-agents/std-wasm-agent.md)

> WebAssembly bindings and memory helpers for the wasm target.

| At a glance | |
|---|---|
| Effects | none |
| Error type | WasmError |
| Owner agent | [std-wasm-agent](../05-agents/std-wasm-agent.md) |

## Purpose

WebAssembly bindings and memory helpers for the wasm target.

## Key API

```setu
export, import, memory, MemoryView
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | WasmError |
| Complexity | memory copy is O(n) in the byte count. |

## Notes

Only the wasm target exposes this module.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [ffi](ffi.md)
- Next: [js](js.md)
