# WP-5.1.2 - Mutex

**Doc ID:** WP-5.1.2 | **Type:** work package | **Owner:** stdlib-sync owner

> Mutex.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 2 engineer-days |

## Scope

lock and unlock with a guard value.. Branch 5.1: The concurrency primitives the runtime needs, implemented over the platform threads of each backend.

## Inputs

- The branch brief in `ops/briefs/WP-5.1.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- The counter test is exact over 100k increments.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.1.3](WP-5.1.3.md)
