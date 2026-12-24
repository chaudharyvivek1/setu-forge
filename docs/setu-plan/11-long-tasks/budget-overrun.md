# Budget overrun and the step boundary

**Doc ID:** LONG-014 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Budget overrun and the step boundary.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A long task can fail by running out of budget: tokens, calls or wall time. The failure is
worse than an error, because the work is lost.

The runtime checks the budget at each step boundary, before an expensive call. When a step
would exceed the cap, the task stops with BudgetExceeded, keeps the partial result and
records the stopping point in the trace. A resume starts from the checkpoint, not from the
beginning.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Missed edge cases](missed-edge-case.md)
- Next: [Checkpointing: what a checkpoint contains](checkpointing.md)
