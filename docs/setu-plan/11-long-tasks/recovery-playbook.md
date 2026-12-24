# Recovery playbook: what to do when a gate fails

**Doc ID:** LONG-030 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Recovery playbook: what to do when a gate fails.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

1. Stop. Do not continue to the next step.
2. Read the gate result: which check, which span, which rule.
3. If the fix is mechanical (a type error, a missing import), apply it and re-run the gate.
4. If the fix needs a new decision (a design change, a broken assumption), revert to the
   checkpoint, record the assumption that was wrong, and hand off with the ledger state.
5. If the same gate fails twice on the same cause, spend a mistake-budget unit and escalate.

The playbook is short on purpose: a long list of options is how a recovery turns into scope
creep.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Replaying a failed long run](failure-replay.md)
- Next: [Metrics for long tasks](metrics-long.md)
