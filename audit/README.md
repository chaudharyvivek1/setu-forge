# Repository audit (P01 of the AI-first upgrade pack)

**When:** 2026-12-26. **Commit audited:** `479e515` (main, clean tree, v0.0.2 in `package.json`).
**Method:** every finding was reproduced in a checkout of `main` — `npm run build`, `npm test`
(2,244 tests at the audit; 2,247 after A-01), `bash tools/verify.sh` (VERIFY PASSED), and the
CLI. No source behaviour was changed by this task.

| File | What it answers |
|---|---|
| [repository-map.md](repository-map.md) | the real pipeline, entry points, module boundaries, what is wired into the CLI and what is not |
| [capability-matrix.csv](capability-matrix.csv) | feature × status × proof × targets |
| [claims-ledger.md](claims-ledger.md) | every public claim, the evidence, the discrepancy, the correction |
| [test-inventory.md](test-inventory.md) | the test suite by type and by area |
| [architecture-findings.md](architecture-findings.md) | the structural findings, ranked |
| [risk-register.md](risk-register.md) | severity, likelihood, impact, mitigation |
| [priority-backlog.md](priority-backlog.md) | the first ten bounded work packages |

**Headline:** the compiler is real on the JavaScript and Python targets (core corpus 200/200 on
both), 11 of the 17 emitters compile and run in CI, and the gate is green. The largest gap is not
a missing feature but **wiring**: 38 of the 52 `src/` modules are library-only — their checks
exist and are tested, but `setuc check` never calls them (exhaustiveness, ownership, concurrency,
traits, contracts, duplicates, closures, monomorphisation, and the whole agent runtime). The
README's "exhaustiveness checked" is therefore not true of the CLI today.

The pack's own baseline (its `00_START_HERE/01-repository-evidence-and-scope.md`) was written from
the public page before this work: it cites 2,041 tests and five backends. Both are now stale —
see `claims-ledger.md` for what has since been fixed and what has not.
