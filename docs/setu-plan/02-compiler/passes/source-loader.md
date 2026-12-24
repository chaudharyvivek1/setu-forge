# Source loader

**Doc ID:** PASS-001 | **Type:** compiler pass | **Owner:** [pass-source-loader-agent](../../05-agents/pass-source-loader-agent.md)

> Reads files, resolves module paths, detects cycles in the import graph.

| At a glance | |
|---|---|
| Phase | front |
| Input | files |
| Output | module graph |
| Owner agent | [pass-source-loader-agent](../../05-agents/pass-source-loader-agent.md) |
| Snapshot test | S-001 |

## What it does

Reads files, resolves module paths, detects cycles in the import graph.

## Checks and failures

- Path exists
- module name matches path
- no import cycle.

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
- Next: [Lexer](lexer.md)
