# Context budgeting across a long task

**Doc ID:** LONG-023 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Context budgeting across a long task.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

The context window is a budget like any other. The plan allocates it in four buckets: the
task statement and constraints (fixed, 5%), the ledger and assumption log (10%), the files
the next step touches (up to 60%), and the last two gate results (10%), with 15% left for
the model's own reasoning.

The rule that follows: the agent reads the files the next step touches, not the files the
task has touched. Summaries fill the rest.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Session handoff: starting a fresh session cleanly](session-handoff.md)
- Next: [The mistake budget and escalation](mistake-budget.md)
