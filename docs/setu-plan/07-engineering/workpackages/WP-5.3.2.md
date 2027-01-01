# WP-5.3.2 - Chunk sizing

**Doc ID:** WP-5.3.2 | **Type:** work package | **Owner:** numeric owner

> Chunk sizing.

| At a glance | |
|---|---|
| Area | numeric |
| Phase | 5 |
| Estimate | 2 engineer-days |

## Scope

Pick a chunk so each worker gets at least one block.. Branch 5.3: Split the output rows of matmul across the pool, with the same numeric result as the single-threaded kernel.

## Inputs

- The branch brief in `ops/briefs/WP-5.3.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- No worker starves on a 512-row matmul.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.3.3](WP-5.3.3.md)
