# SIR verifier

**Doc ID:** PASS-018 | **Type:** compiler pass | **Owner:** [pass-sir-verifier-agent](../../05-agents/pass-sir-verifier-agent.md)

> Checks the IR invariants: types, block terminators, dominance, effect tags.

| At a glance | |
|---|---|
| Phase | middle |
| Input | SIR |
| Output | verified SIR |
| Owner agent | [pass-sir-verifier-agent](../../05-agents/pass-sir-verifier-agent.md) |
| Snapshot test | S-018 |

## What it does

Checks the IR invariants: types, block terminators, dominance, effect tags.

## Checks and failures

- SIR invariant violation (compiler bug
- emits a bug report).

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
- Previous: [HIR to SIR lowering](hir-to-sir.md)
- Next: [Monomorphiser](monomorphiser.md)
