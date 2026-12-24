# Lexer

**Doc ID:** PASS-002 | **Type:** compiler pass | **Owner:** [pass-lexer-agent](../../05-agents/pass-lexer-agent.md)

> Turns source text into tokens with byte offsets and trivia attached.

| At a glance | |
|---|---|
| Phase | front |
| Input | text |
| Output | token stream |
| Owner agent | [pass-lexer-agent](../../05-agents/pass-lexer-agent.md) |
| Snapshot test | S-002 |

## What it does

Turns source text into tokens with byte offsets and trivia attached.

## Checks and failures

- Unterminated literal
- invalid escape
- invalid number.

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
- Previous: [Source loader](source-loader.md)
- Next: [Parser](parser.md)
