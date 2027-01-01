# WP-5.4.4 - Model documentation

**Doc ID:** WP-5.4.4 | **Type:** work package | **Owner:** stdlib-sync owner

> Model documentation.

| At a glance | |
|---|---|
| Area | stdlib-sync |
| Phase | 5 |
| Estimate | 1 engineer-days |

## Scope

One page stating what Setu guarantees.. Branch 5.4: One documented memory model, emitted to std::atomic and Rust atomics, with the same ordering guarantees on both.

## Inputs

- The branch brief in `ops/briefs/WP-5.4.4.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Page published.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-5.5.1](WP-5.5.1.md)
