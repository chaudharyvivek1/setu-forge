# The assumption log

**Doc ID:** LONG-017 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The assumption log.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

One record per assumption: the statement, where it came from, the step that created it, the
changes that would invalidate it, and the check that confirms it.

An entry is re-checked when its expiry triggers, and it is deleted when the task ends: an
assumption that outlives its task is a fact, and facts belong in the project memory store,
not in a task log.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The progress ledger](progress-ledger.md)
- Next: [Invariant re-checks every N steps](invariant-recheck.md)
