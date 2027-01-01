# WP-4.2.3 - read_at

**Doc ID:** WP-4.2.3 | **Type:** work package | **Owner:** stdlib-fs owner

> read_at.

| At a glance | |
|---|---|
| Area | stdlib-fs |
| Phase | 4 |
| Estimate | 1 engineer-days |

## Scope

Read n bytes at an offset.. Branch 4.2: Open, stat, read and map a file, with path handling that works on Windows and Linux.

## Inputs

- The branch brief in `ops/briefs/WP-4.2.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Reads the last 16 bytes correctly.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.2.4](WP-4.2.4.md)
