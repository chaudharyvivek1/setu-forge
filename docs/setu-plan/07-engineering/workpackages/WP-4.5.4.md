# WP-4.5.4 - Copy-count test

**Doc ID:** WP-4.5.4 | **Type:** work package | **Owner:** typecheck owner

> Copy-count test.

| At a glance | |
|---|---|
| Area | typecheck |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

Assert zero copies in the forward pass.. Branch 4.5: Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code.

## Inputs

- The branch brief in `ops/briefs/WP-4.5.4.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Test passes on the 10M model.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.1.1](WP-5.1.1.md)
