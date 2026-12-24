# The progress ledger

**Doc ID:** LONG-016 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The progress ledger.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

The ledger is the plan for the task, written before the first edit: one line per intended
change, with the file, the span, the expected check and the status.

Three rules. The ledger is written before the edit. A line moves to verified only when the
named check ran. The task cannot report done with a line in the applied state.

The ledger is what makes a long task reviewable: a reviewer reads the ledger and the AST
diff side by side and sees the difference in one pass.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Checkpointing: what a checkpoint contains](checkpointing.md)
- Next: [The assumption log](assumption-log.md)
