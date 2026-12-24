# std.cli

**Doc ID:** STD-063 | **Type:** standard library | **Owner:** [std-cli-agent](../05-agents/std-cli-agent.md)

> Command-line parsing with typed options.

| At a glance | |
|---|---|
| Effects | io |
| Error type | CliError |
| Owner agent | [std-cli-agent](../05-agents/std-cli-agent.md) |

## Purpose

Command-line parsing with typed options.

## Key API

```setu
Command, Option, parse_args, help
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | io |
| Error type | CliError |
| Complexity | parse_args is O(n) in the argument count. |

## Notes

Generated help text comes from the option descriptions.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [semver](semver.md)
