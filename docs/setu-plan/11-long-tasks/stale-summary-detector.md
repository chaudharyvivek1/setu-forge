# The stale summary detector

**Doc ID:** LONG-027 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The stale summary detector.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

A module summary is trusted only when its source hash matches the file on disk. The detector
is a hash comparison: if the file changed, the summary is recomputed, not reused.

The failure mode this removes is subtle: an agent reading a summary that describes an older
version of the file writes code against a signature that no longer exists. The detector turns
that into a fresh summary and, if the signature changed, a diff the agent can see.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Self-checks an agent runs before claiming done](self-check.md)
- Next: [The long-task benchmark: 200 steps, 40 files](long-task-benchmark.md)
