# Source map writer

**Doc ID:** PASS-037 | **Type:** compiler pass | **Owner:** [pass-source-map-writer-agent](../../05-agents/pass-source-map-writer-agent.md)

> Writes the mapping from generated positions back to Setu positions.

| At a glance | |
|---|---|
| Phase | back |
| Input | target source |
| Output | source map |
| Owner agent | [pass-source-map-writer-agent](../../05-agents/pass-source-map-writer-agent.md) |
| Snapshot test | S-037 |

## What it does

Writes the mapping from generated positions back to Setu positions.

## Checks and failures

- Unmapped generated range (warning).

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
- Previous: [Code emitter](code-emitter.md)
- Next: [Output formatter check](formatter-check.md)
