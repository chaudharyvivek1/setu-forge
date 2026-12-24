# The mistake budget and escalation

**Doc ID:** LONG-024 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The mistake budget and escalation.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A mistake budget is the number of failed gates a task may spend before it stops and asks
for help: three is the default. It is not a target; it is a stop rule.

When the budget is spent, the task stops with a report: the failed gates, the diff so far,
the ledger state and the assumption log. That report is what a human reads, and it is short
because the ledger is short.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Context budgeting across a long task](context-budget.md)
- Next: [Atomic steps and rollback](rollback.md)
