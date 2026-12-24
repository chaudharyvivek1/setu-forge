# Type erasure and monomorphisation per target

**Doc ID:** PASS-032 | **Type:** compiler pass | **Owner:** [pass-type-erasure-agent](../../05-agents/pass-type-erasure-agent.md)

> Applies the target's type strategy: erasure for JS, reification for Java, generics for Go.

| At a glance | |
|---|---|
| Phase | back |
| Input | backend IR |
| Output | target-shaped IR |
| Owner agent | [pass-type-erasure-agent](../../05-agents/pass-type-erasure-agent.md) |
| Snapshot test | S-032 |

## What it does

Applies the target's type strategy: erasure for JS, reification for Java, generics for Go.

## Checks and failures

- Unrepresentable type on this target.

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
- Previous: [SIR to backend IR](sir-to-backend-ir.md)
- Next: [Name mangler](name-mangler.md)
