# WP-5.5.3 - Repro test

**Doc ID:** WP-5.5.3 | **Type:** work package | **Owner:** numeric owner

> Repro test.

| At a glance | |
|---|---|
| Area | numeric |
| Phase | 5 |
| Estimate | 1 engineer-days |

## Scope

A test that runs the model twice and compares.. Branch 5.5: The same input produces the same tokens whatever the thread count, so a benchmark number can be trusted and a bug reproduced.

## Inputs

- The branch brief in `ops/briefs/WP-5.5.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Test passes.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.5.4](WP-5.5.4.md)
