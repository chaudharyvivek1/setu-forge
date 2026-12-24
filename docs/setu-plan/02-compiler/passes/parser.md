# Parser

**Doc ID:** PASS-003 | **Type:** compiler pass | **Owner:** [pass-parser-agent](../../05-agents/pass-parser-agent.md)

> Builds a lossless syntax tree that keeps every token, so the formatter can round-trip.

| At a glance | |
|---|---|
| Phase | front |
| Input | tokens |
| Output | concrete syntax tree |
| Owner agent | [pass-parser-agent](../../05-agents/pass-parser-agent.md) |
| Snapshot test | S-003 |

## What it does

Builds a lossless syntax tree that keeps every token, so the formatter can round-trip.

## Checks and failures

- Unexpected token
- expected token
- unbalanced delimiter.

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
- Previous: [Lexer](lexer.md)
- Next: [CST to AST lowering](cst-to-ast.md)
