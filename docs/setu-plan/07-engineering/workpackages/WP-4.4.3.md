# WP-4.4.3 - Tensor table

**Doc ID:** WP-4.4.3 | **Type:** work package | **Owner:** stdlib-io owner

> Tensor table.

| At a glance | |
|---|---|
| Area | stdlib-io |
| Phase | 4 |
| Estimate | 2 engineer-days |

## Scope

Name, dims, type, offset for every tensor.. Branch 4.4: Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights.

## Inputs

- The branch brief in `ops/briefs/WP-4.4.3.md` and the roadmap page `ops/ROADMAP-PHASE-4-5.md`.

## Outputs

- The code, the test, the doc update and a changelog line.

## Acceptance

- Count and names match the reference.
- The change has a test that fails before it and passes after it.
- The docs page for the changed behaviour is updated in the same pull request.

---

## Related

- [Folder index](INDEX.md)
- Next: [WP-4.4.4](WP-4.4.4.md)
