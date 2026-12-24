# Verification gates at each step boundary

**Doc ID:** LONG-019 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Verification gates at each step boundary.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A gate is a check that must pass before the next step starts. There are four: compile,
ledger match, affected tests, and the review gate for a patch that changes behaviour.

A gate that fails stops the task. The stop is the point: a long task that continues after a
failed gate is how a small mistake becomes a large one. The recovery playbook (see
11-long-tasks/recovery-playbook.md) says what to do next.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Invariant re-checks every N steps](invariant-recheck.md)
- Next: [The patch review gate](patch-review-gate.md)
