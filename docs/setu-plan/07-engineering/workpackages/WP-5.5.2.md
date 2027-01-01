# WP-5.5.2 - Seed plumbing

**Doc ID:** WP-5.5.2 | **Type:** work package | **Owner:** numeric owner

> Seed plumbing.

| At a glance | |
|---|---|
| Area | numeric |
| Phase | 5 |
| Estimate | 2 engineer-days |

## Scope

One seed controls sampling everywhere.. Branch 5.5: The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced.

## Inputs

- The branch brief in `ops/briefs/WP-5.5.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Same seed gives the same tokens.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.5.3](WP-5.5.3.md)
