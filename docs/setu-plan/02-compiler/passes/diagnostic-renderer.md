# Diagnostic renderer

**Doc ID:** PASS-040 | **Type:** compiler pass | **Owner:** [pass-diagnostic-renderer-agent](../../05-agents/pass-diagnostic-renderer-agent.md)

> Renders diagnostics as human text, JSON for tools, or SARIF for CI.

| At a glance | |
|---|---|
| Phase | shared |
| Input | diagnostics |
| Output | rendered text or JSON |
| Owner agent | [pass-diagnostic-renderer-agent](../../05-agents/pass-diagnostic-renderer-agent.md) |
| Snapshot test | S-040 |

## What it does

Renders diagnostics as human text, JSON for tools, or SARIF for CI.

## Checks and failures

- Unknown diagnostic code.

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
- Previous: [Linker](linker.md)
- Next: [Incremental engine](incremental-engine.md)
