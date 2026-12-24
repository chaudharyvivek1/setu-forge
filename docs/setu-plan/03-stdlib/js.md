# std.js

**Doc ID:** STD-050 | **Type:** standard library | **Owner:** [std-js-agent](../05-agents/std-js-agent.md)

> JavaScript interop for the js target.

| At a glance | |
|---|---|
| Effects | none |
| Error type | JsError |
| Owner agent | [std-js-agent](../05-agents/std-js-agent.md) |

## Purpose

JavaScript interop for the js target.

## Key API

```setu
eval_js, JsValue, import_js
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | JsError |
| Complexity | eval_js is O(n) in the snippet; JsValue access is O(1). |

## Notes

JsValue is untyped; convert at the boundary.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [wasm](wasm.md)
- Next: [py](py.md)
