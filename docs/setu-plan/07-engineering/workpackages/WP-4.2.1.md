# WP-4.2.1 - File handle

**Doc ID:** WP-4.2.1 | **Type:** work package | **Owner:** stdlib-fs owner

> File handle.

| At a glance | |
|---|---|
| Area | stdlib-fs |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

open(path, mode) returns a handle.. Branch 4.2: Open, stat, read and map a file, with path handling that works on Windows and Linux.

## Inputs

- The branch brief in `ops/briefs/WP-4.2.1.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- A file opens and closes.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.2.2](WP-4.2.2.md)
