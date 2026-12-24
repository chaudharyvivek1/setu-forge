# Macro expander

**Doc ID:** PASS-007 | **Type:** compiler pass | **Owner:** [pass-macro-expander-agent](../../05-agents/pass-macro-expander-agent.md)

> Expands macros and derive attributes with hygiene renaming.

| At a glance | |
|---|---|
| Phase | front |
| Input | AST with symbol ids |
| Output | expanded AST |
| Owner agent | [pass-macro-expander-agent](../../05-agents/pass-macro-expander-agent.md) |
| Snapshot test | S-007 |

## What it does

Expands macros and derive attributes with hygiene renaming.

## Checks and failures

- Hygiene failure
- macro recursion limit
- bad macro argument count.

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
- Previous: [Name resolution](name-resolution.md)
- Next: [Attribute checker](attribute-checker.md)
