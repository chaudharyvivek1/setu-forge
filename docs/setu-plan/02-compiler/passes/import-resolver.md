# Import resolver

**Doc ID:** PASS-005 | **Type:** compiler pass | **Owner:** [pass-import-resolver-agent](../../05-agents/pass-import-resolver-agent.md)

> Links every import to a module id and builds the package's item table.

| At a glance | |
|---|---|
| Phase | front |
| Input | AST |
| Output | resolved AST |
| Owner agent | [pass-import-resolver-agent](../../05-agents/pass-import-resolver-agent.md) |
| Snapshot test | S-005 |

## What it does

Links every import to a module id and builds the package's item table.

## Checks and failures

- Unknown module
- unknown import item
- private item imported.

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
- Previous: [CST to AST lowering](cst-to-ast.md)
- Next: [Name resolution](name-resolution.md)
