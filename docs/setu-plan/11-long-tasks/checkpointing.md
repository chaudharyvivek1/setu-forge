# Checkpointing: what a checkpoint contains

**Doc ID:** LONG-015 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Checkpointing: what a checkpoint contains.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A checkpoint is the smallest state that lets a fresh session continue: the ledger, the
assumption log, the last green test result, the list of changed files with their hashes, and
the next step.

A checkpoint is written at every verified step, not at the end of the task. Writing one is
cheap (a few hundred bytes) and it turns a 200-step task into a sequence of short tasks with
a known state between them. The rule: a checkpoint that cannot be resumed from is a bug in
the task, not in the runtime.

The file format is one JSON object; the schema is in 11-long-tasks/checkpointing.md.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Budget overrun and the step boundary](budget-overrun.md)
- Next: [The progress ledger](progress-ledger.md)
