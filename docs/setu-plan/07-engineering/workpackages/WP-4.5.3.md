# WP-4.5.3 - Pass to a kernel

**Doc ID:** WP-4.5.3 | **Type:** work package | **Owner:** typecheck owner

> Pass to a kernel.

| At a glance | |
|---|---|
| Area | typecheck |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

Kernels accept views as well as owned buffers.. Branch 4.5: Views that borrow a slice of a mapping or an arena and cannot outlive it, so a kernel can read weights with no copy and no unsafe code.

## Inputs

- The branch brief in `ops/briefs/WP-4.5.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- matmul runs on a view.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.5.4](WP-4.5.4.md)
