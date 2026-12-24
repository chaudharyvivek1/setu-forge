# std.agent

**Doc ID:** STD-053 | **Type:** standard library | **Owner:** [std-agent-agent](../05-agents/std-agent-agent.md)

> Agent runtime types: Task, Budget, Handoff, Context.

| At a glance | |
|---|---|
| Effects | none |
| Error type | AgentError |
| Owner agent | [std-agent-agent](../05-agents/std-agent-agent.md) |

## Purpose

Agent runtime types: Task, Budget, Handoff, Context.

## Key API

```setu
Task, Budget, Context, Handoff, Tool
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | AgentError |
| Complexity | A task step is O(1) plus the step's own cost. |

## Notes

This module is what agent blocks lower into.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [java](java.md)
- Next: [llm](llm.md)
