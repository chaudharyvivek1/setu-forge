# Silent behaviour changes

**Doc ID:** LONG-010 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Silent behaviour changes.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A silent behaviour change is a rewrite that compiles, passes the existing tests and changes
what the code does on an input nobody tested. It is the class the compiler cannot catch by
type alone.

Three mechanisms cover it. Contracts: a requires or ensures clause the rewrite must satisfy.
Property tests: for_all over the input space, written before the rewrite. The AST diff
review: a reviewer agent reads the diff against the spec sentence, not against the code.

A rewrite is accepted only when one of the three is present. That rule is in the patch gate
and in the review checklist; it is the single most valuable rule in this part of the plan.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Hallucinated APIs and name resolution](hallucinated-api.md)
- Next: [Stale caches and the hash contract](stale-cache.md)
