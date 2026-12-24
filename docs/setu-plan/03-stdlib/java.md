# std.java

**Doc ID:** STD-052 | **Type:** standard library | **Owner:** [std-java-agent](../05-agents/std-java-agent.md)

> Java interop for the java target.

| At a glance | |
|---|---|
| Effects | none |
| Error type | JavaError |
| Owner agent | [std-java-agent](../05-agents/std-java-agent.md) |

## Purpose

Java interop for the java target.

## Key API

```setu
JavaObject, class_for
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | JavaError |
| Complexity | class_for is O(1) after the class is loaded. |

## Notes

Generic Java types need an explicit cast helper.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [py](py.md)
- Next: [agent](agent.md)
