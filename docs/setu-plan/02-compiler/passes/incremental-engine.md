# Incremental engine

**Doc ID:** PASS-041 | **Type:** compiler pass | **Owner:** [pass-incremental-engine-agent](../../05-agents/pass-incremental-engine-agent.md)

> Decides what to re-run after an edit using the query graph and content hashes.

| At a glance | |
|---|---|
| Phase | shared |
| Input | file hashes, query graph |
| Output | reused query results |
| Owner agent | [pass-incremental-engine-agent](../../05-agents/pass-incremental-engine-agent.md) |
| Snapshot test | S-041 |

## What it does

Decides what to re-run after an edit using the query graph and content hashes.

## Checks and failures

- Stale cache entry (recomputed).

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
- Previous: [Diagnostic renderer](diagnostic-renderer.md)
- Next: [Conformance runner](conformance-runner.md)
