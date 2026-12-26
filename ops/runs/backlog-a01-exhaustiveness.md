# Backlog A-01 — the exhaustiveness checker is wired into `setuc check`

**When:** 2026-12-26. **Gate:** 2,247 tests (2,241 pass, 6 skipped), VERIFY PASSED.
**Why:** audit finding A-3 / risk R-1 — `src/exhaustiveness/check.ts` (PASS-011, E4031) was
reachable only through the SIR `match-lower` pass, so a match that left a variant out passed
`setuc check` with 0 diagnostics.

## Change

- `src/cli.ts` — `analyzeSource` now runs `checkExhaustiveness(resolution.ast, expressions.types)`
  after the expression check and before the effect check; its diagnostics join
  `analysisDiagnostics`.
- a non-exhaustive match is **E4031** "Non-exhaustive match" from `setuc check` (exit 1);
  an arm an earlier arm already covers is the warning **W1006**.
- new test `tests/typecheck/exhaustiveness-wired.test.ts` — "typecheck: setuc check reports
  E4031 for a non-exhaustive match": the partial match reports E4031 and fails the check, the
  exhaustive one is clean, a wildcard makes an int match exhaustive, W1006 marks the unreachable
  arm, the report is pure, and the checker's detail names the missing case.

## Fallout (all fixed here)

- `tests/backend/js-defer.test.ts` — its E8902 probe source `match v { 1 | n => n, _ => 0 }` now
  reports the W1006 warning; the assertion expects `["W1006"]` instead of `[]`.
- the structured-diagnostics benchmark measurement moved by one diagnostic: 387 → **388**,
  28,946 → **29,018** text tokens, 56,922 → **57,042** JSON tokens (still −96.6 %). The report was
  regenerated and the pinned numbers in `tests/benchmark/token-claims.test.ts` updated.
- `docs/guides/pitfalls.md` — the `match` entry now describes E4031/W1006 instead of calling the
  missing arm a run-time-only error.

## Next

A-02 (one front-end driver), A-03 (version from one place), A-06 (ownership + concurrency).
