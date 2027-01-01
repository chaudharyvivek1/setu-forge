# WP-5.4.2 - Ordering annotations

**Doc ID:** WP-5.4.2 | **Type:** work package | **Owner:** stdlib-sync owner

> Ordering annotations.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 2 engineer-days |

## Scope

A parameter naming the ordering.. Branch 5.4: One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both.

## Inputs

- The branch brief in `ops/briefs/WP-5.4.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Each ordering compiles on both backends.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.4.3](WP-5.4.3.md)
