# Why long tasks fail: small mistakes that compound

**Doc ID:** LONG-001 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Why long tasks fail: small mistakes that compound.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A short task fails loudly: the code does not compile or the test is red. A long task fails
quietly: by step 60 the change is 95% right, and the remaining 5% is spread over files the
agent has already forgotten. That is the failure this plan is built against.

Three properties make long tasks different:

1. **The context is a sample, not a copy.** The model sees a window of the repository, chosen
   earlier, at a time when the code was different.
2. **Mistakes do not announce themselves.** A wrong helper name or a stale assumption compiles
   fine and is caught only by a test that may not exist.
3. **Cost is superlinear.** One wrong assumption forces a re-read of the files that depend on
   it, and a re-read is the most expensive turn an agent takes.

The compiler can remove two of the three. A wrong name becomes E3001, a wrong type becomes
E4xxx, a stale summary is rejected by its hash. What the compiler cannot see is a stale
*assumption*: the agent believed the function returns a list and it returns a map, and the
code compiles because the type was never written down. That is why this part of the plan is
about records and re-checks, not only about types.

---

## Related

- [Folder index](INDEX.md)
- Next: [The twelve mistake classes of a long task](mistake-taxonomy.md)
