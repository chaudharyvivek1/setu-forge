# CST to AST lowering

**Doc ID:** PASS-004 | **Type:** compiler pass | **Owner:** [pass-cst-to-ast-agent](../../05-agents/pass-cst-to-ast-agent.md)

> Drops trivia and turns the concrete tree into a typed abstract syntax tree.

| At a glance | |
|---|---|
| Phase | front |
| Input | concrete syntax tree |
| Output | typed AST |
| Owner agent | [pass-cst-to-ast-agent](../../05-agents/pass-cst-to-ast-agent.md) |
| Snapshot test | S-004 |

## What it does

Drops trivia and turns the concrete tree into a typed abstract syntax tree.

## Checks and failures

- Malformed node
- missing required clause.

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
- Previous: [Parser](parser.md)
- Next: [Import resolver](import-resolver.md)
