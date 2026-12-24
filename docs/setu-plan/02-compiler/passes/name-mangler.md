# Name mangler

**Doc ID:** PASS-033 | **Type:** compiler pass | **Owner:** [pass-name-mangler-agent](../../05-agents/pass-name-mangler-agent.md)

> Produces collision-free names per target and honours @rename.

| At a glance | |
|---|---|
| Phase | back |
| Input | target-shaped IR |
| Output | named IR |
| Owner agent | [pass-name-mangler-agent](../../05-agents/pass-name-mangler-agent.md) |
| Snapshot test | S-033 |

## What it does

Produces collision-free names per target and honours @rename.

## Checks and failures

- Name collision after mangling.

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
- Previous: [Type erasure and monomorphisation per target](type-erasure.md)
- Next: [Import rewriter](import-rewriter.md)
