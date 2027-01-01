# WP-5.5.1 - Fixed reduction order

**Doc ID:** WP-5.5.1 | **Type:** work package | **Owner:** numeric owner

> Fixed reduction order.

| At a glance | |
|---|---|
| Area | numeric |
| Phase | 5 |
| Estimate | 3 engineer-days |

## Scope

Reduce in a fixed order regardless of workers.. Branch 5.5: The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced.

## Inputs

- The branch brief in `ops/briefs/WP-5.5.1.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Token ids match at 1 and 4 threads.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.5.2](WP-5.5.2.md)
