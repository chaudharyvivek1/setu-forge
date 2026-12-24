# std.policy

**Doc ID:** STD-059 | **Type:** standard library | **Owner:** [std-policy-agent](../05-agents/std-policy-agent.md)

> Guardrail policies and tool allow-lists.

| At a glance | |
|---|---|
| Effects | none |
| Error type | PolicyError |
| Owner agent | [std-policy-agent](../05-agents/std-policy-agent.md) |

## Purpose

Guardrail policies and tool allow-lists.

## Key API

```setu
Policy, allow, deny, check
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | none |
| Error type | PolicyError |
| Complexity | check is O(n) in the rule count. |

## Notes

A denial is a terminal event, not a retry.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [eval](eval.md)
- Next: [diff](diff.md)
