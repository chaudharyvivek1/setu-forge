# Stale assumptions and the assumption log

**Doc ID:** LONG-004 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Stale assumptions and the assumption log.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

An assumption is a sentence the agent treated as true without checking it: "this function is
pure", "this list is sorted", "the field is nullable". Assumptions are useful; unchecked
assumptions that never expire are how a long task goes wrong.

The assumption log is a small, typed record attached to a task. Each entry has the statement,
the file and span it came from, the step that created it, and an expiry: the set of changes
that would invalidate it. When a file in the expiry set changes, the entry is marked stale
and the agent must re-check it before relying on it again.

The log is not free: it costs about 40 tokens per entry. The rule is that an assumption
earns its place only if a wrong answer would cost a re-read. In practice a 200-step task
carries 15 to 30 entries.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Context drift: the view diverges from the repository](drift.md)
- Next: [Half-done edits and the progress ledger](half-done-edits.md)
