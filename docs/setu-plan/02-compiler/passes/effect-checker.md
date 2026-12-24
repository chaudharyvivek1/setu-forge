# Effect checker

**Doc ID:** PASS-013 | **Type:** compiler pass | **Owner:** [pass-effect-checker-agent](../../05-agents/pass-effect-checker-agent.md)

> Computes the effect set of every function and verifies declared effects.

| At a glance | |
|---|---|
| Phase | front |
| Input | typed HIR |
| Output | HIR with effect sets |
| Owner agent | [pass-effect-checker-agent](../../05-agents/pass-effect-checker-agent.md) |
| Snapshot test | S-013 |

## What it does

Computes the effect set of every function and verifies declared effects.

## Checks and failures

- Undeclared effect
- effect in a pure function
- handler mismatch.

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
- Previous: [Ownership and borrow checker](borrow-checker.md)
- Next: [Capability checker](capability-checker.md)
