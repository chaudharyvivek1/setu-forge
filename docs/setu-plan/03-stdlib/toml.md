# std.toml

**Doc ID:** STD-009 | **Type:** standard library | **Owner:** [std-toml-agent](../05-agents/std-toml-agent.md)

> TOML parse and serialise, used for setu.toml and config.

| At a glance | |
|---|---|
| Effects | none |
| Error type | TomlError |
| Owner agent | [std-toml-agent](../05-agents/std-toml-agent.md) |

## Purpose

TOML parse and serialise, used for setu.toml and config.

## Key API

```setu
parse, stringify
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | TomlError |
| Complexity | parse is O(n); unknown keys are an error, not a warning. |

## Notes

Subset only; unknown keys are an error.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [json](json.md)
- Next: [yaml](yaml.md)
