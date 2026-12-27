# The trait impl checker is wired into `setuc check`

**When:** 2026-12-27. **Gate:** 2,274 tests (2,268 pass, 6 skipped), VERIFY PASSED.
**Why:** the rest of audit finding A-3 — `src/traits/` (LANG-025) checked every impl block
against the trait it names, but no CLI command called it.

## Change

- `src/build/pipeline.ts`: `runFrontEnd` runs `checkImpls(buildTraitTable(resolution.ast))` after
  the concurrency checker; its diagnostics join the analysis diagnostics, so `check`, `build`,
  `run`, `sir` and `explain` all report them.
- a trait impl mistake is now a compile error from `setuc check`:
  **E3009** unknown trait · **E3026** two impls of one trait for one type ·
  **E3011** a method the trait requires is missing · **E3012** a method the trait does not declare.
- new test `tests/typecheck/traits-wired.test.ts`.

## Fallout

The structured-diagnostics benchmark moved by one diagnostic (391 → **392**,
29,287 → **29,341** text tokens, 57,464 → **57,568** JSON tokens, still −96.2 %): an error-corpus
fixture has an impl block that the checker now reports. Report regenerated, pinned numbers
updated.

## Still library-only

contracts (`src/contracts/`), duplicates (`src/duplicates/`), monomorphisation (`src/mono/`),
closure conversion (`src/closures/`).
