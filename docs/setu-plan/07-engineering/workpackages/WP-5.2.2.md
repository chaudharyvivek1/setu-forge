# WP-5.2.2 - Work-stealing queue

**Doc ID:** WP-5.2.2 | **Type:** work package | **Owner:** stdlib-sync owner

> Work-stealing queue.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 4 engineer-days |

## Scope

A per-thread deque with stealing.. Branch 5.2: A pool sized to the physical core count that keeps threads alive between tokens, with a work-stealing queue for uneven rows.

## Inputs

- The branch brief in `ops/briefs/WP-5.2.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Uneven tasks finish in balanced time.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.2.3](WP-5.2.3.md)
