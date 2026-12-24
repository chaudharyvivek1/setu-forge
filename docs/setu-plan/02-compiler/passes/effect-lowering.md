# Effect handler lowering

**Doc ID:** PASS-023 | **Type:** compiler pass | **Owner:** [pass-effect-lowering-agent](../../05-agents/pass-effect-lowering-agent.md)

> Resolves each effect operation to the innermost installed handler.

| At a glance | |
|---|---|
| Phase | middle |
| Input | SIR with state machines |
| Output | SIR with handler calls |
| Owner agent | [pass-effect-lowering-agent](../../05-agents/pass-effect-lowering-agent.md) |
| Snapshot test | S-023 |

## What it does

Resolves each effect operation to the innermost installed handler.

## Checks and failures

- Missing handler
- handler type mismatch.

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
- Previous: [Async lowering](async-lowering.md)
- Next: [Match lowering](match-lowering.md)
