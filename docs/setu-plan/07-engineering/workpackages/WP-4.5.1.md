# WP-4.5.1 - View type

**Doc ID:** WP-4.5.1 | **Type:** work package | **Owner:** typecheck owner

> View type.

| At a glance | |
|---|---|
| Area | typecheck |
| Phase | 4 |
| Estimate | 3 engineer-days |

## Scope

buffer_view[T] with offset and length.. Branch 4.5: Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code.

## Inputs

- The branch brief in `ops/briefs/WP-4.5.1.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- A view reads the parent's bytes.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.5.2](WP-4.5.2.md)
