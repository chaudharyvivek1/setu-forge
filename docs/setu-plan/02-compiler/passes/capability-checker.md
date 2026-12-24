# Capability checker

**Doc ID:** PASS-014 | **Type:** compiler pass | **Owner:** [pass-capability-checker-agent](../../05-agents/pass-capability-checker-agent.md)

> Compares the program's effects with the manifest capabilities.

| At a glance | |
|---|---|
| Phase | front |
| Input | HIR with effect sets |
| Output | HIR with capability facts |
| Owner agent | [pass-capability-checker-agent](../../05-agents/pass-capability-checker-agent.md) |
| Snapshot test | S-014 |

## What it does

Compares the program's effects with the manifest capabilities.

## Checks and failures

- Capability not declared
- over-broad capability.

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
- Previous: [Effect checker](effect-checker.md)
- Next: [Contract checker](contract-checker.md)
