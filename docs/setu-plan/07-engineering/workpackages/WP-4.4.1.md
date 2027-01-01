# WP-4.4.1 - mmap shim

**Doc ID:** WP-4.4.1 | **Type:** work package | **Owner:** stdlib-io owner

> mmap shim.

| At a glance | |
|---|---|
| Area | stdlib-io |
| Phase | 4 |
| Estimate | 3 engineer-days |

## Scope

Map a file read-only and expose bytes.. Branch 4.4: Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights.

## Inputs

- The branch brief in `ops/briefs/WP-4.4.1.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Mapping reads the first 16 bytes.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.4.2](WP-4.4.2.md)
