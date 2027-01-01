# WP-5.1.1 - Thread spawn and join

**Doc ID:** WP-5.1.1 | **Type:** work package | **Owner:** stdlib-sync owner

> Thread spawn and join.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 3 engineer-days |

## Scope

spawn(fn) returns a handle with join.. Branch 5.1: The concurrency primitives the runtime needs, implemented over the platform threads of each backend.

## Inputs

- The branch brief in `ops/briefs/WP-5.1.1.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Two threads run and join.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.1.2](WP-5.1.2.md)
