# Replaying a failed long run

**Doc ID:** LONG-029 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Replaying a failed long run.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A failed long task is replayed from its last checkpoint with the recorded effect handlers:
same time, same randomness, same tool answers. The replay is deterministic, so the failure
reproduces at the same step.

The replay is what turns a postmortem into a test: the failing step becomes a regression
case with the same inputs, and the next run of the benchmark includes it.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The long-task benchmark: 200 steps, 40 files](long-task-benchmark.md)
- Next: [Recovery playbook: what to do when a gate fails](recovery-playbook.md)
