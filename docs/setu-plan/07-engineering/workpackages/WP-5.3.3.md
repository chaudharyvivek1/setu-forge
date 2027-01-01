# WP-5.3.3 - Parallel reduction

**Doc ID:** WP-5.3.3 | **Type:** work package | **Owner:** numeric owner

> Parallel reduction.

| At a glance | |
|---|---|
| Area | numeric |
| Phase | 5 |
| Estimate | 2 engineer-days |

## Scope

Parallel dot products for vector-matrix.. Branch 5.3: Split the output rows of matmul across the pool, with the same numeric result as the single-threaded kernel.

## Inputs

- The branch brief in `ops/briefs/WP-5.3.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Parity within 1e-5.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.3.4](WP-5.3.4.md)
