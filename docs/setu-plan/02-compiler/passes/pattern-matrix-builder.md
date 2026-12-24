# Pattern matrix builder

**Doc ID:** PASS-016 | **Type:** compiler pass | **Owner:** [pass-pattern-matrix-builder-agent](../../05-agents/pass-pattern-matrix-builder-agent.md)

> Builds the pattern matrix used by exhaustiveness and match lowering.

| At a glance | |
|---|---|
| Phase | middle |
| Input | typed HIR |
| Output | pattern matrix |
| Owner agent | [pass-pattern-matrix-builder-agent](../../05-agents/pass-pattern-matrix-builder-agent.md) |
| Snapshot test | S-016 |

## What it does

Builds the pattern matrix used by exhaustiveness and match lowering.

## Checks and failures

- Internal: malformed pattern row.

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
- Previous: [Contract checker](contract-checker.md)
- Next: [HIR to SIR lowering](hir-to-sir.md)
