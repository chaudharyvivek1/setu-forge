# WP-4.3.2 - Typed reads

**Doc ID:** WP-4.3.2 | **Type:** work package | **Owner:** stdlib-io owner

> Typed reads.

| At a glance | |
|---|---|
| Area | stdlib-io |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

u16, u32, u64, f32, f64.. Branch 4.3: A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu.

## Inputs

- The branch brief in `ops/briefs/WP-4.3.2.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Each reads the expected value.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.3.3](WP-4.3.3.md)
