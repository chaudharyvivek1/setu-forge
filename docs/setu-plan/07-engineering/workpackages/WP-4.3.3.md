# WP-4.3.3 - String read

**Doc ID:** WP-4.3.3 | **Type:** work package | **Owner:** stdlib-io owner

> String read.

| At a glance | |
|---|---|
| Area | stdlib-io |
| Phase | 4 |
| Estimate | 1 engineer-days |

## Scope

Length-prefixed string with a length cap.. Branch 4.3: A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu.

## Inputs

- The branch brief in `ops/briefs/WP-4.3.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- A 10 MB claim is rejected.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.3.4](WP-4.3.4.md)
