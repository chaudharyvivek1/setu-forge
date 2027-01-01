# WP-4.1.3 - Aligned allocation

**Doc ID:** WP-4.1.3 | **Type:** work package | **Owner:** stdlib-memory owner

> Aligned allocation.

| At a glance | |
|---|---|
| Area | stdlib-memory |
| Phase | 4 |
| Estimate | 1 engineer-days |

## Scope

32-byte aligned buffers for SIMD.. Branch 4.1: An allocator with an arena for weights and scratch buffers, plus alignment control that the SIMD kernels need.

## Inputs

- The branch brief in `ops/briefs/WP-4.1.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Address is aligned in a test.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.1.4](WP-4.1.4.md)
