# Stale caches and the hash contract

**Doc ID:** LONG-011 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> Stale caches and the hash contract.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A cache is only as good as its key. Three caches exist in the plan: the module summary, the
context pack, and the build cache. Each is keyed by a hash that covers everything that could
change the answer: source hash for the summary, pack content plus model id for the pack,
content hash plus compiler version for the build.

The failure mode is a cache hit on a stale entry. The defence is that the hash is computed
from the content, not from a timestamp or a path, so a stale hit is impossible unless the
hash itself is wrong. The test is a mutation test: change one byte, the hash must change.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Silent behaviour changes](silent-behaviour-change.md)
- Next: [Wrong file and the path check](wrong-file.md)
