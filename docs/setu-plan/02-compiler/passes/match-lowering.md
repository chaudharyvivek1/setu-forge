# Match lowering

**Doc ID:** PASS-024 | **Type:** compiler pass | **Owner:** [pass-match-lowering-agent](../../05-agents/pass-match-lowering-agent.md)

> Compiles match expressions into decision trees over tag tests and field reads.

| At a glance | |
|---|---|
| Phase | middle |
| Input | SIR with handler calls |
| Output | decision-tree SIR |
| Owner agent | [pass-match-lowering-agent](../../05-agents/pass-match-lowering-agent.md) |
| Snapshot test | S-024 |

## What it does

Compiles match expressions into decision trees over tag tests and field reads.

## Checks and failures

- Internal: unhandled pattern row.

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
- Previous: [Effect handler lowering](effect-lowering.md)
- Next: [Inliner](inline-pass.md)
