# Metrics for long tasks

**Doc ID:** LONG-031 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Metrics for long tasks.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

| Metric | Target | Measured by |
|---|---|---|
| Gate failure rate per step | under 4% | trace |
| Steps after the first green test | under 25% of the task | trace |
| Token cost per accepted patch | down 55% against the baseline | token counter |
| Ledger match on the final diff | above 0.9 | review gate |
| Stale summary accepted | 0 | hash check |
| Tasks finishing with a partial result | under 10% | trace |
| Replays that reproduce exactly | 100% | replay harness |

---

## Related

- [Folder index](INDEX.md)
- Previous: [Recovery playbook: what to do when a gate fails](recovery-playbook.md)
