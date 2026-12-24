# Ownership and borrow checker

**Doc ID:** PASS-012 | **Type:** compiler pass | **Owner:** [pass-borrow-checker-agent](../../05-agents/pass-borrow-checker-agent.md)

> Checks that references do not outlive their owners and that mutation is exclusive.

| At a glance | |
|---|---|
| Phase | front |
| Input | typed HIR |
| Output | typed HIR with lifetimes |
| Owner agent | [pass-borrow-checker-agent](../../05-agents/pass-borrow-checker-agent.md) |
| Snapshot test | S-012 |

## What it does

Checks that references do not outlive their owners and that mutation is exclusive.

## Checks and failures

- Use after move
- double move
- conflicting borrow.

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
- Previous: [Exhaustiveness checker](exhaustiveness-checker.md)
- Next: [Effect checker](effect-checker.md)
