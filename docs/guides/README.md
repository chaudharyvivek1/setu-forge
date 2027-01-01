# Guides

**Doc ID:** GUIDE-000 | **Type:** guide index | **Owner:** [Vivek Chaudhary](../../ops/owner.json)

> The index of `docs/guides`: the how-to pages that are not part of the plan document set.

These guides describe how to use the Setu compiler that exists in this repository today. They are
not specification: the plan in `docs/setu-plan` is. Where a guide and the plan disagree, the plan
wins and the guide says so.

| Guide | What it covers |
|---|---|
| [What Setu Forge is](overview.md) | The plain answer: what Setu is, the problem it solves, what `setuc` and the language provide, the RagForge port, and the honest status of what is real today. |
| [Pitfalls by construct](pitfalls.md) | The mistake, what the compiler prints for it, and the form that is accepted instead, for each core construct: `let` and `const`, `if` and `else`, `match`, loops, `defer`, functions, closures, Option and Result, structs and enums, effects, generics, `?` propagation and `if let`. |
| [Migrating between Setu language versions](migration.md) | How a program moves from one language version to the next: the plan's versioning and deprecation rules, the register of deprecated forms (`DEPRECATION_TABLE` in `src/migrate/deprecation.ts`), and the mechanical rewrites `migrate` performs. |
| [Stdlib effects and complexity](stdlib-effects.md) | Which effect set each standard library module declares and what the plan says each operation costs. The standard library is planned, not implemented. |
| [Recovery runbook](recovery-runbook.md) | What to do when a gate fails, for each failure mode the plan's recovery playbook names: symptom, first check, action and stop rule, grounded in the gates (`src/gates`), the mistake budget (`src/budget`), the ledger, checkpoint and assumption modules, and `bash tools/verify.sh`. Says which failure modes have no tooling yet. |
| [The Setu memory model](memory-model.md) | What Setu guarantees when two threads touch the same memory: sequentially consistent by default, the `memory_order` argument and its three orderings, the same guarantee on C++ `std::atomic` and Rust atomics, and the E8xxx rule for a target that cannot express an ordering. |
| [Determinism and replay](determinism.md) | What Setu Forge guarantees is deterministic — byte-identical rebuilds (principles 5, VER-009), the same tokens at any thread count (WP-5.5.1, WP-5.5.2), a replay test (WP-5.5.3), a recorded run that replays exactly (VER-010, T-049) — and what is not guaranteed. |

## Owner

Every page in this folder, and every page in `docs/diagnostics` and `docs/backends`, says who
owns it. The owner is the `**Owner:**` field of the page's front matter — the block of
`**Field:** value` lines under the title — and its value is a link, not a bare name, so a reader
can open the page that owns the one they are reading.

The link names one of two things:

- **The work package that produced the page**, as a link to its page in the plan:
  `**Owner:** [WP-140](../setu-plan/07-engineering/workpackages/WP-140.md)`. This is the
  owner of a page a single work package wrote — `pitfalls.md` is WP-140, `stdlib-effects.md` is
  WP-143, `docs/diagnostics/families.md` is WP-141, `docs/backends/feature-matrix.md` is WP-142.
- **The maintainer**, as a link to the identity record in `ops/owner.json`:
  `**Owner:** [Vivek Chaudhary](../../ops/owner.json)`. This is the owner of a page no single work
  package produced — a folder index such as this one, which is kept by hand as the pages beside
  it change.

A generated page carries its owner line from its generator, because the generator rewrites the
whole page: change the generator, never the page. The catalogue pages of `docs/diagnostics`
(`E10xx.md` … `E40xx.md`, `messages.md`) are generated: they carry the generator's marker or the
generator's own `docs owner` field rather than an owner link, and their owner is the work package
that owns the generator.

`tests/docs/owner-links.test.ts` — the acceptance test `docs: owner links on every page` — holds
the convention: it walks the three folders, requires an owner line whose link resolves on every
page, and accepts a page with no owner line only when the page is marked generated.

## Related

- [Diagnostic messages catalogue](../diagnostics/messages.md)
- [Diagnostic message style guide](../diagnostics/style-guide.md)
- [Documentation style guide](../setu-plan/09-process/docs-style.md)
- [Repository layout](../setu-plan/09-process/repo-layout.md)
