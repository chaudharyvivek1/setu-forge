# WP-5.4.3 - Backend emit

**Doc ID:** WP-5.4.3 | **Type:** work package | **Owner:** stdlib-sync owner

> Backend emit.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 2 engineer-days |

## Scope

std::atomic and core::sync::atomic.. Branch 5.4: One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both.

## Inputs

- The branch brief in `ops/briefs/WP-5.4.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Parity test on both.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.4.4](WP-5.4.4.md)
