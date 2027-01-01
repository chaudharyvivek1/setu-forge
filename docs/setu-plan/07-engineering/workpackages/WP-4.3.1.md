# WP-4.3.1 - Byte cursor

**Doc ID:** WP-4.3.1 | **Type:** work package | **Owner:** stdlib-io owner

> Byte cursor.

| At a glance | |
|---|---|
| Area | stdlib-io |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

A cursor with position, limit and a read_u8.. Branch 4.3: A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu.

## Inputs

- The branch brief in `ops/briefs/WP-4.3.1.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Position advances by one.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.3.2](WP-4.3.2.md)
