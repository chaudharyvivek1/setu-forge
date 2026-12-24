# Exhaustiveness checker

**Doc ID:** PASS-011 | **Type:** compiler pass | **Owner:** [pass-exhaustiveness-checker-agent](../../05-agents/pass-exhaustiveness-checker-agent.md)

> Proves every match covers all cases and reports the missing patterns.

| At a glance | |
|---|---|
| Phase | front |
| Input | typed HIR |
| Output | typed HIR with coverage facts |
| Owner agent | [pass-exhaustiveness-checker-agent](../../05-agents/pass-exhaustiveness-checker-agent.md) |
| Snapshot test | S-011 |

## What it does

Proves every match covers all cases and reports the missing patterns.

## Checks and failures

- Non-exhaustive match
- unreachable pattern.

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
- Previous: [Type checker](type-checker.md)
- Next: [Ownership and borrow checker](borrow-checker.md)
