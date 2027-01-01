# WP-4.1.2 - Arena

**Doc ID:** WP-4.1.2 | **Type:** work package | **Owner:** stdlib-memory owner

> Arena.

| At a glance | |
|---|---|
| Area | stdlib-memory |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

A bump arena with a reset.. Branch 4.1: An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need.

## Inputs

- The branch brief in `ops/briefs/WP-4.1.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Reset frees everything in one call.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.1.3](WP-4.1.3.md)
