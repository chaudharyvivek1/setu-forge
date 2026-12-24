# Invariant re-checks every N steps

**Doc ID:** LONG-018 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Invariant re-checks every N steps.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Three invariants are cheap enough to re-check at every checkpoint: the tree compiles, the
tests that were green are still green, and the exported signature list is unchanged unless
the task says otherwise.

The re-check is not a full test run: it is the compiler plus the tests the ledger marks as
affected. It costs seconds and it catches the class of mistake that a later step introduced
into an earlier one.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The assumption log](assumption-log.md)
- Next: [Verification gates at each step boundary](verification-gates.md)
