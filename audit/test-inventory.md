# Test inventory

**Command:** `npm test` → `node --test dist/tests/` — **2,244 tests, 2,238 pass, 6 skipped,
0 fail** (184 test files under `tests/`). **Gate:** `bash tools/verify.sh` → VERIFY PASSED.

## By type

| Type | Where | Files | What it proves |
|---|---|---|---|
| unit | `tests/types`, `tests/typecheck`, `tests/frontend`, `tests/hir`, `tests/sir`, `tests/passes`, `tests/effects`, … | ~60 | one module's behaviour, by assertion |
| backend emit + run | `tests/backend/` | 33 | the emitted code of each backend; the JS/Python tests run it under `node`/`python3` |
| conformance | `tests/conformance/` | 6 | the core corpus (200 cases) on js and py, the error corpus (224 cases), the edge corpus (60 cases) |
| differential fuzz | `tests/fuzz/` | 2 | the js and py targets agree on generated programs; the exclusion list is accurate |
| CLI contract | `tests/cli/` + `tests/cli*.test.ts` | 6 | exit codes, `--check`/`--write`, JSON and SARIF shape over the 484-file corpus |
| docs | `tests/docs/` | 12 | every doc count, link, catalogue page, style rule |
| grammar | `tests/grammar/` | 2 | the `.ebnf` matches the parser (precedence table by CST nesting) |
| benchmarks | `tests/benchmark/` | 8 | the numbers in the report equal what the benchmark computes |
| fleet / ledger / gates / runtime / lsp / replay / … | their folders | ~40 | the long-task and agent-runtime libraries |

## Skips

6 tests skip, all with the same reason: **`no JDK on PATH`** (the Java compile-and-run cases in
`tests/backend/java*.test.ts`). They run in `.github/workflows/backends.yml`, where the runner has
a JDK — `ok java` appears in the log.

## Assertion quality

- the JS and Python backends are judged by **running** the emitted program (`node`, `python3`)
  and comparing stdout — not by string snapshots alone;
- the conformance runner compares stdout, exit code and diagnostics per case;
- the docs tests recompute counts from the filesystem, so a stale count fails;
- the benchmark tests recompute each reported number from the benchmark code;
- `tests/fixtures/**` holds the corpus and per-backend fixtures (the release fixture under
  `tests/fixtures/release/good/dist/` is committed through a `.gitignore` negation).

## Gaps in the suite

- **the library-only modules are tested as libraries, not through the CLI** — no test asserts that
  `setuc check` reports E4031 for a non-exhaustive match (it does not).
- **no test pins the CLI version string against `package.json`** (they disagree: 0.0.1 vs 0.0.2).
- the corpus is single-file programs; there is no multi-module (`import`) end-to-end corpus.
- no test runs `npm pack` and installs the tarball in a clean directory.
