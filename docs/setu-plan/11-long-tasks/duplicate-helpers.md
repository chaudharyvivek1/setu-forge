# Duplicate helpers and the AST duplicate check

**Doc ID:** LONG-006 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Duplicate helpers and the AST duplicate check.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

The same helper written twice is a correctness problem, not a style one: the two copies
drift, and a later fix lands in only one of them.

The check runs on the AST, not the text: two functions with the same normalised body (names
and literals ignored) are reported with both locations. It is a warning (W1050 family), and
the fix is to keep one and call it.

The same check catches the mirror image: a call to a helper that exists in three copies
with three different behaviours. That case is an error only if a test shows the difference,
which is why the check is paired with the property-test agent.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Half-done edits and the progress ledger](half-done-edits.md)
- Next: [Forgotten constraints and the constraint pin](forgotten-constraints.md)
