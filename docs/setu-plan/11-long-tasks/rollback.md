# Atomic steps and rollback

**Doc ID:** LONG-025 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Atomic steps and rollback.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Each ledger line is applied as one atomic change: the edit plus the check that verifies it.
If the check fails, the change is reverted to the checkpoint rather than repaired in place.

Repairing in place is how a task accumulates half-done edits. Rollback keeps the tree at a
known state, and the failed attempt stays in the trace for the postmortem.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The mistake budget and escalation](mistake-budget.md)
- Next: [Self-checks an agent runs before claiming done](self-check.md)
