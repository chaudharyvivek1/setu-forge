# Contract checker

**Doc ID:** PASS-015 | **Type:** compiler pass | **Owner:** [pass-contract-checker-agent](../../05-agents/pass-contract-checker-agent.md)

> Turns requires/ensures into proof obligations and discharges what it can.

| At a glance | |
|---|---|
| Phase | front |
| Input | HIR with capability facts |
| Output | verified HIR |
| Owner agent | [pass-contract-checker-agent](../../05-agents/pass-contract-checker-agent.md) |
| Snapshot test | S-015 |

## What it does

Turns requires/ensures into proof obligations and discharges what it can.

## Checks and failures

- Contract violation
- unprovable obligation (warning).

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
- Previous: [Capability checker](capability-checker.md)
- Next: [Pattern matrix builder](pattern-matrix-builder.md)
