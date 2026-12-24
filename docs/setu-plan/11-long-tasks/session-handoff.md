# Session handoff: starting a fresh session cleanly

**Doc ID:** LONG-022 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Session handoff: starting a fresh session cleanly.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A fresh session gets a handoff payload, not a transcript: the goal, the ledger, the
assumption log, the checkpoint, the last gate result and the next step. The payload is
typed and its size is capped (about 1,500 tokens), which is what makes a 200-step task
affordable: the agent does not re-read the history, it reads the state.

The handoff is the same record the runtime writes at a checkpoint, so there is one format
and one test.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Regression memory: every fixed bug becomes a case](regression-memory.md)
- Next: [Context budgeting across a long task](context-budget.md)
