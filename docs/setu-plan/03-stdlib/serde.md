# std.serde

**Doc ID:** STD-044 | **Type:** standard library | **Owner:** [std-serde-agent](../05-agents/std-serde-agent.md)

> Serialisation traits and derive support.

| At a glance | |
|---|---|
| Effects | none |
| Error type | SerdeError |
| Owner agent | [std-serde-agent](../05-agents/std-serde-agent.md) |

## Purpose

Serialisation traits and derive support.

## Key API

```setu
Serialize, Deserialize, @derive
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | SerdeError |
| Complexity | Serialising is O(n) in the value size. |

## Notes

Format-independent; json and toml plug into it.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [async](async.md)
- Next: [test](test.md)
