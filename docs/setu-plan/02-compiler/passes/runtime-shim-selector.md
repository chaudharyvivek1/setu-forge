# Runtime shim selector

**Doc ID:** PASS-035 | **Type:** compiler pass | **Owner:** [pass-runtime-shim-selector-agent](../../05-agents/pass-runtime-shim-selector-agent.md)

> Chooses the runtime shim files needed by the features actually used.

| At a glance | |
|---|---|
| Phase | back |
| Input | module plan |
| Output | module plan plus shim list |
| Owner agent | [pass-runtime-shim-selector-agent](../../05-agents/pass-runtime-shim-selector-agent.md) |
| Snapshot test | S-035 |

## What it does

Chooses the runtime shim files needed by the features actually used.

## Checks and failures

- Missing shim for a used feature.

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
- Previous: [Import rewriter](import-rewriter.md)
- Next: [Code emitter](code-emitter.md)
