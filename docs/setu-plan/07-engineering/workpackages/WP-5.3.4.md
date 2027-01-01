# WP-5.3.4 - Benchmark page

**Doc ID:** WP-5.3.4 | **Type:** work package | **Owner:** numeric owner

> Benchmark page.

| At a glance | |
|---|---|
| Area | numeric |
| Phase | 5 |
| Estimate | 1 engineer-days |

## Scope

Scaling table 1, 2, 4 threads.. Branch 5.3: Split the output rows of matmul across the pool, with the same numeric result as the single-threaded kernel.

## Inputs

- The branch brief in `ops/briefs/WP-5.3.4.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Page regenerates from results.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.4.1](WP-5.4.1.md)
