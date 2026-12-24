# Wrong file and the path check

**Doc ID:** LONG-012 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Wrong file and the path check.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Editing the wrong file is cheap to prevent and expensive to miss: two files with the same
basename, a generated copy and a source copy, a path that resolves through a symlink.

The patch gate resolves the path, checks it against the task ledger, and refuses a write to
a generated file or outside the package root. The ledger entry names the file, so a write
to another file is a mismatch the gate reports before the edit lands.

The cost is one line in the ledger. The saving is the whole class of "I edited the wrong
copy" failures.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Stale caches and the hash contract](stale-cache.md)
- Next: [Missed edge cases](missed-edge-case.md)
