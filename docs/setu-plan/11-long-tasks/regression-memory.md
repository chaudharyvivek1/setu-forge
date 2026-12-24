# Regression memory: every fixed bug becomes a case

**Doc ID:** LONG-021 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Regression memory: every fixed bug becomes a case.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A bug that was fixed once must not come back. The regression memory is the corpus: every
fixed bug becomes a corpus case with the input that failed and the expected output.

The case is small (one file, one assertion) and permanent. It runs on every commit and on
every backend, so a later change that re-breaks it fails the build with the case id in the
message. The number of cases is the project's memory of its own mistakes.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The patch review gate](patch-review-gate.md)
- Next: [Session handoff: starting a fresh session cleanly](session-handoff.md)
