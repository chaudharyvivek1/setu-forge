# HIR to SIR lowering

**Doc ID:** PASS-017 | **Type:** compiler pass | **Owner:** [pass-hir-to-sir-agent](../../05-agents/pass-hir-to-sir-agent.md)

> Lowers typed HIR to the typed, target-neutral Setu IR.

| At a glance | |
|---|---|
| Phase | middle |
| Input | typed HIR |
| Output | SIR |
| Owner agent | [pass-hir-to-sir-agent](../../05-agents/pass-hir-to-sir-agent.md) |
| Snapshot test | S-017 |

## What it does

Lowers typed HIR to the typed, target-neutral Setu IR.

## Checks and failures

- Unsupported construct for the selected profile.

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
- Previous: [Pattern matrix builder](pattern-matrix-builder.md)
- Next: [SIR verifier](sir-verifier.md)
