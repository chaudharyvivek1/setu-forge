# std.prompt

**Doc ID:** STD-055 | **Type:** standard library | **Owner:** [std-prompt-agent](../05-agents/std-prompt-agent.md)

> Prompt template rendering and escaping.

| At a glance | |
|---|---|
| Effects | none |
| Error type | PromptError |
| Owner agent | [std-prompt-agent](../05-agents/std-prompt-agent.md) |

## Purpose

Prompt template rendering and escaping.

## Key API

```setu
render, Template, escape
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | PromptError |
| Complexity | render is O(n) in the template size. |

## Notes

Templates are compile-time constants.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [llm](llm.md)
- Next: [context](context.md)
