# Scope creep and the patch review gate

**Doc ID:** LONG-008 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Scope creep and the patch review gate.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Scope creep is any change the task did not ask for: a reformatted block, a renamed variable,
a "small cleanup". It costs review time and it hides the real change.

The gate compares the AST diff with the task's ledger. A change that is not in the ledger is
either added to it with a reason, or reverted. The gate is a tool, not a prompt: it runs on
the diff, so it cannot be talked out of it.

The measurable version: the review gate reports the ratio of ledger lines to changed lines.
A ratio below 0.6 means the patch does more than it says, and the reviewer agent sees that
number before reading the diff.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Forgotten constraints and the constraint pin](forgotten-constraints.md)
- Next: [Hallucinated APIs and name resolution](hallucinated-api.md)
