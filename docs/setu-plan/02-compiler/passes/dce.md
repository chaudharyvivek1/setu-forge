# Dead code elimination

**Doc ID:** PASS-028 | **Type:** compiler pass | **Owner:** [pass-dce-agent](../../05-agents/pass-dce-agent.md)

> Removes unreachable blocks and unused pure bindings.

| At a glance | |
|---|---|
| Phase | middle |
| Input | CSE'd SIR |
| Output | trimmed SIR |
| Owner agent | [pass-dce-agent](../../05-agents/pass-dce-agent.md) |
| Snapshot test | S-028 |

## What it does

Removes unreachable blocks and unused pure bindings.

## Checks and failures

- None.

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
- Previous: [Common subexpression elimination](cse.md)
- Next: [Escape analysis](escape-analysis.md)
