# Backlog A-02 and A-03 — one front-end driver, and the version from one place

**When:** 2026-12-27. **Gate:** 2,249 tests (2,243 pass, 6 skipped), VERIFY PASSED.

## A-02 — one front-end driver

`src/cli.ts` had three copies of the six-step front end: `analyzeSource`, `emitSource`, and
`src/build/pipeline.ts:runFrontEnd` (which nothing in the CLI imported). A-01 wired the
exhaustiveness checker into `analyzeSource` only, so `setuc check` reported E4031 while
`setuc build`/`run` did not — the drift the audit predicted.

Now:
- `runFrontEnd` (`src/build/pipeline.ts`) is the one driver and also runs `checkExhaustiveness`;
- `analyzeSource` and `emitSource` call it and adapt the result;
- new test `tests/cli/one-driver.test.ts` — the two entry points report the same diagnostics over
  five sources, and both carry the E4031 pass.

## A-03 — the version from one place

`SETUC_VERSION` was the constant `"0.0.1"` in `src/cli.ts` while `package.json` said `0.0.2`.
It is now read from `package.json` at load time (`readVersion()`), so a release bump is one edit;
`setuc --version` prints `setuc 0.0.2`. The JSON/SARIF tests now interpolate `SETUC_VERSION`
instead of pinning `0.0.1`, and a test asserts `SETUC_VERSION === package.json version`.

## Fallout

- the structured-diagnostics benchmark moved again, by three diagnostics (388 → **391**,
  29,018 → **29,287** text tokens, 57,042 → **57,464** JSON tokens, −96.6 % → **−96.2 %**),
  because `emitSource` now runs the exhaustiveness checker too. Report regenerated; the pinned
  numbers and the README/overview figure updated.
