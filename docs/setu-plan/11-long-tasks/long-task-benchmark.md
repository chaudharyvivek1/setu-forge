# The long-task benchmark: 200 steps, 40 files

**Doc ID:** LONG-028 | **Type:** long-task reliability | **Owner:** long-task-metrics-agent

> The long-task benchmark: 200 steps, 40 files.

| At a glance | |
|---|---|
| Folder | 11-long-tasks |
| Owner | [long-task-metrics-agent](../05-agents/long-task-metrics-agent.md) |

The benchmark task: 200 steps, 40 files, one feature that touches three services, with two
constraints (public API frozen, one function must stay pure). It is scored on four numbers:
the gate failure rate, the number of turns after the first green test, the token cost, and
the diff quality (ledger match and review verdict).

The baseline is a strong agent with a plain repository and no ledger. The Setu run has the
ledger, the gates, the summaries and the checkpoints. The claim the benchmark exists to test
is that the mistake classes in the taxonomy fall and the token cost falls with them.

---

## Related

- [Folder index](INDEX.md)
- Previous: [The stale summary detector](stale-summary-detector.md)
- Next: [Replaying a failed long run](failure-replay.md)
