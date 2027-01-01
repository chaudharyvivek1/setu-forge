# WP-5.2.3 - Physical core default

**Doc ID:** WP-5.2.3 | **Type:** work package | **Owner:** stdlib-sync owner

> Physical core default.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 1 engineer-days |

## Scope

Read physical cores and default to that.. Branch 5.2: A pool sized to the physical core count that keeps threads alive between tokens, with a work-stealing queue for uneven rows.

## Inputs

- The branch brief in `ops/briefs/WP-5.2.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Default is 4 on the reference laptop.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.2.4](WP-5.2.4.md)
