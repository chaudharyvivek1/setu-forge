# Hallucinated APIs and name resolution

**Doc ID:** LONG-009 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Hallucinated APIs and name resolution.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A hallucinated API is a call to a function that does not exist, or exists with a different
signature. It is the most common mistake in generated code and the cheapest to catch: name
resolution reports E3001, the arity check reports E4005, and the type check reports E4004.

The compiler is the detector; the remaining design question is the message. E3001 lists the
three closest names in scope, because the most common cause is a near-miss spelling. The
list is computed by edit distance on the symbol table of the module, so it costs nothing
extra to produce.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Scope creep and the patch review gate](scope-creep.md)
- Next: [Silent behaviour changes](silent-behaviour-change.md)
