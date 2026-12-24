# std.semver

**Doc ID:** STD-062 | **Type:** standard library | **Owner:** [std-semver-agent](../05-agents/std-semver-agent.md)

> Semantic version parsing and comparison.

| At a glance | |
|---|---|
| Effects | none |
| Error type | SemverError |
| Owner agent | [std-semver-agent](../05-agents/std-semver-agent.md) |

## Purpose

Semantic version parsing and comparison.

## Key API

```setu
Version, parse, satisfies
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | SemverError |
| Complexity | parse and satisfies are O(n) in the version length. |

## Notes

Used by the package manager and the release tool.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [glob](glob.md)
- Next: [cli](cli.md)
