# Output formatter check

**Doc ID:** PASS-038 | **Type:** compiler pass | **Owner:** [pass-formatter-check-agent](../../05-agents/pass-formatter-check-agent.md)

> Re-parses the generated source with the target's own parser or formatter to confirm validity.

| At a glance | |
|---|---|
| Phase | back |
| Input | target source |
| Output | verified source |
| Owner agent | [pass-formatter-check-agent](../../05-agents/pass-formatter-check-agent.md) |
| Snapshot test | S-038 |

## What it does

Re-parses the generated source with the target's own parser or formatter to confirm validity.

## Checks and failures

- Generated source does not parse (compiler bug).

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
- Previous: [Source map writer](source-map-writer.md)
- Next: [Linker](linker.md)
