# Conformance runner

**Doc ID:** PASS-042 | **Type:** compiler pass | **Owner:** [pass-conformance-runner-agent](../../05-agents/pass-conformance-runner-agent.md)

> Runs the shared test corpus against every backend and diffs the results.

| At a glance | |
|---|---|
| Phase | shared |
| Input | test corpus |
| Output | pass or fail per target |
| Owner agent | [pass-conformance-runner-agent](../../05-agents/pass-conformance-runner-agent.md) |
| Snapshot test | S-042 |

## What it does

Runs the shared test corpus against every backend and diffs the results.

## Checks and failures

- Behaviour divergence between targets.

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
- Previous: [Incremental engine](incremental-engine.md)
