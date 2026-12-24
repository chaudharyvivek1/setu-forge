# SIR to backend IR

**Doc ID:** PASS-031 | **Type:** compiler pass | **Owner:** [pass-sir-to-backend-ir-agent](../../05-agents/pass-sir-to-backend-ir-agent.md)

> Lowers each SIR instruction to the target's IR or AST node set.

| At a glance | |
|---|---|
| Phase | back |
| Input | optimised SIR |
| Output | backend IR |
| Owner agent | [pass-sir-to-backend-ir-agent](../../05-agents/pass-sir-to-backend-ir-agent.md) |
| Snapshot test | S-031 |

## What it does

Lowers each SIR instruction to the target's IR or AST node set.

## Checks and failures

- Unsupported instruction on this target
- type width mismatch.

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
- Previous: [Loop optimiser](loop-optimiser.md)
- Next: [Type erasure and monomorphisation per target](type-erasure.md)
