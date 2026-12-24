# Self-checks an agent runs before claiming done

**Doc ID:** LONG-026 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Self-checks an agent runs before claiming done.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Five questions, answered from the ledger and the gate results, not from memory: does the
tree compile, are the ledger lines verified, do the affected tests pass, is the exported
signature list unchanged (or is the change intended), and is every assumption either
re-checked or recorded?

A task that cannot answer all five is not done. This is the cheapest part of the plan: it is
a prompt plus a script, and it prevents the "95% done" ending.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Atomic steps and rollback](rollback.md)
- Next: [The stale summary detector](stale-summary-detector.md)
