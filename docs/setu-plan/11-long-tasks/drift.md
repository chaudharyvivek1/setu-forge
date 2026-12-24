# Context drift: the view diverges from the repository

**Doc ID:** LONG-003 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Context drift: the view diverges from the repository.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Drift is the difference between what the agent believes the code looks like and what the
files contain. It grows with every step that changes a file the agent has already read.

Setu's answer has three parts. The module summary carries the hash of the source it was
generated from, so a summary that no longer matches the file is refused rather than used.
The patch gate re-reads the exact span it is about to change, not the file. And the ledger
records which files changed since the last checkpoint, so an agent can ask for the delta
instead of re-reading everything.

The measurable version: a summary read after a change must be rejected at a rate of 100%
when its hash is stale. That is one of the verification claims (VER-052).

---

## Related

- [Folder index](INDEX.md)
- Previous: [The twelve mistake classes of a long task](mistake-taxonomy.md)
- Next: [Stale assumptions and the assumption log](stale-assumptions.md)
