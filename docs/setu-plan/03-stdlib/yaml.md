# std.yaml

**Doc ID:** STD-010 | **Type:** standard library | **Owner:** [std-yaml-agent](../05-agents/std-yaml-agent.md)

> YAML parse and serialise for configuration files.

| At a glance | |
|---|---|
| Effects | none |
| Error type | YamlError |
| Owner agent | [std-yaml-agent](../05-agents/std-yaml-agent.md) |

## Purpose

YAML parse and serialise for configuration files.

## Key API

```setu
parse, stringify
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | YamlError |
| Complexity | Anchors are resolved on read and not preserved on write. |

## Notes

Anchors are resolved; aliases are not preserved on write.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [toml](toml.md)
- Next: [csv](csv.md)
