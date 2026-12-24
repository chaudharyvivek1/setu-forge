# Name resolution

**Doc ID:** PASS-006 | **Type:** compiler pass | **Owner:** [pass-name-resolution-agent](../../05-agents/pass-name-resolution-agent.md)

> Binds every identifier to a symbol id and reports shadowing and ambiguity.

| At a glance | |
|---|---|
| Phase | front |
| Input | resolved AST |
| Output | AST with symbol ids |
| Owner agent | [pass-name-resolution-agent](../../05-agents/pass-name-resolution-agent.md) |
| Snapshot test | S-006 |

## What it does

Binds every identifier to a symbol id and reports shadowing and ambiguity.

## Checks and failures

- Unresolved name
- ambiguous name
- duplicate declaration.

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
- Previous: [Import resolver](import-resolver.md)
- Next: [Macro expander](macro-expander.md)
