# Test and build results — Phase 0 baseline

**Date:** 2026-12-30 · **Commit:** `802534f` (main) · **Node:** v20.20.2 · **npm:** 10.8.2
**OS:** Debian 12 (bookworm), x86_64

## Commands run and their results

| Command | Exit | Result |
|---|---:|---|
| `npm install --no-audit --no-fund` | 0 | typescript 5.6, @types/node 20 installed |
| `npm run typecheck` (`tsc -p tsconfig.json --noEmit`) | 0 | clean, no errors |
| `npm run build` (`tsc -p tsconfig.json`) | 0 | `dist/` written (`dist/src`, `dist/tests`) |
| `node --test dist/tests/` | 0 | **2,357 tests — 2,351 pass, 0 fail, 6 skipped**, 162 s |
| `python3 tools/ledger.py status` | 0 | 150/150 merged, 0 pending, 0 blocked |
| `python3 tools/check_docs.py` | 0 | 2,210 files, 12,879 links, 0 broken, 0 unowned |
| `python3 tools/check_docs_extra.py` | 0 | 628 links checked, 0 broken; 79 claims, 0 wrong |
| `node tools/check_site.mjs` | 0 | 620 pages, 353,018 internal links ok |
| `node tools/gen-docs-site.mjs --check` | 0 | 520 pages, 5,341 links, 0 broken |
| `node tools/check-diagnostic-style.mjs` | 0 | style check passed; catalogue current |
| `node tools/gen-diagnostic-catalogue*.mjs --check` | 0 | all three catalogues in sync |
| `node tools/check-fleet-owners.mjs` | 0 | 2,210 documents, 0 unowned |
| `node tools/gen-fleet-metrics.mjs --check` | 0 | docs/fleet/metrics.md in sync |
| `node tools/gen-real-program-benchmark.mjs --check` | 0 | current |
| `node tools/gen-benchmark-report.mjs --check` | 0 | in sync |

The 6 skipped tests are the JDK-only Java runtime cases (no JDK in this environment).

## Full gate

`bash tools/verify.sh` is the repository's single gate. Its steps, in order:

1. node >= 20
2. registry in sync with the plan docs (`tools/gen_registry.py --check`)
3. plan docs: links, index counts, owners (`tools/check_docs.py`)
4. docs outside the plan (`tools/check_docs_extra.py`)
5. docs site (`tools/gen-docs-site.mjs --check`)
6. public site (`tools/check_site.mjs`)
7. commit identity is the owner's (skipped in CI)
8. ledger valid (150 work packages covered)
9. install dependencies if missing
10. typecheck
11. build (`rm -rf dist && tsc`)
12. tests (`node --test dist/tests/`)
13. fleet owner check
14. fleet metrics page in sync
15. diagnostic docs: style + three catalogue generators `--check`
16. real-program token benchmark in sync
17. determinism: build twice, compare sha256 of every file in `dist/`

`VERIFY PASSED` requires all of them.

## Known test-shape limitations

- Runtime conformance in the suite is js-only (plus py when python3 is installed, plus ts
  compile-only). The other backends are covered by `tools/check-backends.sh` (run by
  `.github/workflows/backends.yml`), which compiles and runs one probe fixture per backend when
  its toolchain is present, and by `tests/backend/toolchain-check.test.ts`; kotlin, dart and zig
  have no execution test.
- The suite is large in file count (2,366 files, 140,366 lines) against 130,169 lines of source.
- `dist/tests` runs the compiled tests; the suite takes ~2.7 minutes on this machine.

## Reproduce

```sh
git clone https://github.com/chaudharyvivek1/setu-forge.git
cd setu-forge
npm install --no-audit --no-fund
npm run build
node --test dist/tests/
bash tools/verify.sh
```
