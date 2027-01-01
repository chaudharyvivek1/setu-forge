# WP-5.2.4 - Thread-count flag

**Doc ID:** WP-5.2.4 | **Type:** work package | **Owner:** stdlib-sync owner

> Thread-count flag.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 1 engineer-days |

## Scope

-t N on the CLI and in the API.. Branch 5.2: A pool sized to the physical core count that keeps threads alive between tokens, with a work-stealing queue for uneven rows.

## Inputs

- The branch brief in `ops/briefs/WP-5.2.4.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Values 1 to 8 accepted.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.3.1](WP-5.3.1.md)
