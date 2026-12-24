# The twelve mistake classes of a long task

**Doc ID:** LONG-002 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The twelve mistake classes of a long task.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

Every failure seen in a long agent task falls into one of twelve classes. Each has a named
detector in this plan and a work package that builds it.

| Class | Example | Detector |
|---|---|---|
| Context drift | The agent edits a version of the file that no longer exists | summary hash check |
| Stale assumption | A fact from turn 4 is wrong by turn 40 | assumption log with expiry |
| Half-done edit | A rename applied in two of three places | compile error plus the ledger |
| Duplicate helper | The same function written twice | AST duplicate check |
| Forgotten constraint | "Do not change the public API" lost at turn 30 | constraint pin in the ledger |
| Scope creep | Extra changes nobody asked for | AST diff review gate |
| Hallucinated API | A call to a function that does not exist | name resolution (E3001) |
| Silent behaviour change | A condition reordered, tests still pass | contract plus property test |
| Stale cache | A cached summary for an older file | hash mismatch, cache refused |
| Wrong file | An edit to a similarly named path | path check in the patch gate |
| Missed edge case | Empty list, zero, unicode | exhaustiveness plus edge-case corpus |
| Budget overrun | The task dies at turn 80 with no result | budget guard at step boundary |

---

## Related

- [Folder index](INDEX.md)
- Previous: [Why long tasks fail: small mistakes that compound](why-long-tasks-fail.md)
- Next: [Context drift: the view diverges from the repository](drift.md)
