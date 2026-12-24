# Linker

**Doc ID:** PASS-039 | **Type:** compiler pass | **Owner:** [pass-linker-agent](../../05-agents/pass-linker-agent.md)

> Builds the module link order and the shim inclusion list for the target.

| At a glance | |
|---|---|
| Phase | back |
| Input | module plan |
| Output | link plan |
| Owner agent | [pass-linker-agent](../../05-agents/pass-linker-agent.md) |
| Snapshot test | S-039 |

## What it does

Builds the module link order and the shim inclusion list for the target.

## Checks and failures

- Cycle in the link order
- duplicate symbol.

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
- Previous: [Output formatter check](formatter-check.md)
- Next: [Diagnostic renderer](diagnostic-renderer.md)
