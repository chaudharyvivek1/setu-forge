# Loop optimiser

**Doc ID:** PASS-030 | **Type:** compiler pass | **Owner:** [pass-loop-optimiser-agent](../../05-agents/pass-loop-optimiser-agent.md)

> Hoists invariants and turns @tailcall recursion into loops.

| At a glance | |
|---|---|
| Phase | middle |
| Input | SIR with stack allocations |
| Output | optimised loops |
| Owner agent | [pass-loop-optimiser-agent](../../05-agents/pass-loop-optimiser-agent.md) |
| Snapshot test | S-030 |

## What it does

Hoists invariants and turns @tailcall recursion into loops.

## Checks and failures

- None.

## Invariants

- The pass never accepts a program it should reject; a false acceptance is a soundness bug and has priority over any other work.
- The pass is a pure function of its input: the same input gives the same output.
- Diagnostics carry a stable code, a cause and a fix.

## Ordering and incrementality

- The pass runs after the passes named in its input type and before the ones named in its output type.
- It is a query in the incremental graph keyed by the content hash of its input, so an edit re-runs only the queries that depend on the changed file.

## Acceptance checks

- Unit tests cover every check listed above.
- The pass runs on the whole conformance corpus with a snapshot test.
- The pass is listed in the pipeline diagram in 00-overview/architecture.md.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Escape analysis](escape-analysis.md)
- Next: [SIR to backend IR](sir-to-backend-ir.md)
