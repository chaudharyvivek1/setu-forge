# Backlog A-06 — the ownership and concurrency checkers are wired into `setuc check`

**When:** 2026-12-27. **Gate:** 2,251 tests (2,245 pass, 6 skipped), VERIFY PASSED.
**Why:** audit finding A-3 / risk R-1 — `src/ownership/check.ts` (E60xx) and
`src/concurrency/check.ts` (E61xx) were libraries with tests that the CLI never called.

## Change

- `src/build/pipeline.ts:runFrontEnd` now runs `checkOwnership(resolution.ast, { resolution })`
  and `checkConcurrency(modelFromSource(source, { ast: resolution.ast }))` after the
  exhaustiveness checker; their diagnostics join `analysisDiagnostics`, so every CLI command that
  goes through the front end (check, build, run, sir, explain) reports them.
- `src/concurrency/check.ts` — `SourceCheckOptions` gained an optional `ast`: the caller's
  already-parsed tree is used instead of lexing and parsing the source again.
- new test `tests/typecheck/ownership-concurrency-wired.test.ts` — E6004 on
  `tests/fixtures/ownership/fail-double-move.setu`, E6010 on
  `tests/fixtures/concurrency/fail-lock-order-conflict.setu`, and a clean fixture for each
  reporting no code from those families.

## What it reports now

```
$ setuc check tests/fixtures/ownership/fail-double-move.setu
… error[E6004]: Double move of the same value

$ setuc check tests/fixtures/concurrency/fail-lock-order-conflict.setu
… error[E6010]: Lock order cycle
```

No existing test changed: the 200-case core corpus and the 224 error cases report nothing new
(the checks only fire on a move or a lock path).

## Still library-only

the trait resolver (`src/traits/`), the contracts checker (`src/contracts/`), the duplicate
helper check (`src/duplicates/`), monomorphisation (`src/mono/`) and closure conversion
(`src/closures/`).
