# Backlog A-07b — the multi-module conformance corpus

**When:** 2026-12-27. **Gate:** 2,270 tests (2,264 pass, 6 skipped), VERIFY PASSED.

A-07a made `import "path" as name` work on the JavaScript target. This is the corpus that keeps
it working: five small programs of two or three modules under
`tests/fixtures/corpus/modules/<id>/`, each holding an entry `main.setu`, the modules it imports,
and `main.expected.json` in the shape the single-file corpus uses.

| Case | What it covers | Prints |
|---|---|---|
| `mm01-helper-call` | one import, one call: `m.double(21)` | 42 |
| `mm02-two-modules` | two imports, two aliases, both used | 5, 20 |
| `mm03-nested-path` | `import "lib/triple"` — a path with a directory segment | 42 |
| `mm04-chain` | main → mid → leaf: the loader follows the chain | 16 |
| `mm05-arg-and-loop` | the imported fn called in a `while` loop with a computed argument | 30 |

`tests/conformance/multi-module.test.ts` (3 tests): five cases, each checked clean
(`setuc check` → ok (0 diagnostics)) and run on js with the exact stdout, plus a guard that each
case really imports a second module.

The 200-case core corpus is single-file programs and is untouched: a multi-module case cannot be
one file, so it lives in a directory of its own and its runner reads the directory.
