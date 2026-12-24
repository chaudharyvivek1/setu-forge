# Half-done edits and the progress ledger

**Doc ID:** LONG-005 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Half-done edits and the progress ledger.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A half-done edit is the most expensive mistake in the list, because it looks finished. A
rename applied in two of three places, an import added but the use removed, a test written
for the old behaviour.

The progress ledger is the countermeasure. It is a list of the edits a task intends to make,
written before the first edit, each with a status: planned, applied, verified. The compiler
closes the gap: a rename that misses a use is a compile error, and a missing import is E3001.
The ledger closes the other gap: a change that was planned and never applied is visible
before the task claims to be done.

The rule: a task does not report completion while an entry is in the applied state. It must
reach verified (the check ran) or dropped (with a reason).

---

## Related

- [Folder index](INDEX.md)
- Previous: [Stale assumptions and the assumption log](stale-assumptions.md)
- Next: [Duplicate helpers and the AST duplicate check](duplicate-helpers.md)
