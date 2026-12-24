# std.py

**Doc ID:** STD-051 | **Type:** standard library | **Owner:** [std-py-agent](../05-agents/std-py-agent.md)

> Python interop for the py target.

| At a glance | |
|---|---|
| Effects | none |
| Error type | PyError |
| Owner agent | [std-py-agent](../05-agents/std-py-agent.md) |

## Purpose

Python interop for the py target.

## Key API

```setu
import_py, PyObject
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | PyError |
| Complexity | import_py is O(1) after the module is loaded. |

## Notes

Interop calls are marked and counted by the linter.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [js](js.md)
- Next: [java](java.md)
