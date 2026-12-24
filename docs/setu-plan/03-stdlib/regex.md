# std.regex

**Doc ID:** STD-012 | **Type:** standard library | **Owner:** [std-regex-agent](../05-agents/std-regex-agent.md)

> Regular expressions with a compile-time literal form.

| At a glance | |
|---|---|
| Effects | none |
| Error type | RegexError |
| Owner agent | [std-regex-agent](../05-agents/std-regex-agent.md) |

## Purpose

Regular expressions with a compile-time literal form.

## Key API

```setu
Regex, match, find_all, replace
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | RegexError |
| Complexity | A literal pattern is compiled at compile time; matching is the engine's cost. |

## Notes

A regex literal is checked at compile time for syntax errors.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [csv](csv.md)
- Next: [datetime](datetime.md)
