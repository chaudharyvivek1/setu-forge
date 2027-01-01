# WP-4.3.2 verify

- **Package:** WP-4.3.2 — Typed reads (stdlib-io, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head 1d3ae586)
- **Implementing commit:** 4de4c8ed (base c856d4cb)
- **Verified:** 2027-01-01, round 014, verify lane

```
WP-4.3.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/typed-reads.test.ts -> fail (as expected) — tsc: `error TS2551: Property 'read_u16' does not exist on type 'Cursor'. Did you mean 'read_u8'?`; `node --test dist/tests/stdlib/io/typed-reads.test.js` -> exit 1, `# tests 3 / # pass 0 / # fail 3`, first failure `not ok 1 - typed reads: u16, u32, u64, f32, f64 read the expected value`
  after:  tests/stdlib/io/typed-reads.test.ts -> pass (exit 0, `# pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 1d3ae586

| Check | Result |
|---|---|
| node >= 20 (v20.20.2) | ok |
| agents/registry.json and ops/workpackages.json match docs/setu-plan | ok |
| docs/setu-plan is internally consistent | ok |
| docs/guides, docs/diagnostics, docs/backends, docs/benchmark, docs/fleet are consistent (WP-145) | ok |
| the docs site built from docs/guides, docs/diagnostics, docs/backends, docs/benchmark and docs/fleet has no broken link (WP-106) | ok |
| the built site in docs/ has no broken internal link and every page carries its title, description and share image | ok |
| HEAD commit is authored as the owner | ok |
| ops/ledger.json covers all 150 work packages | ok |
| tsc --noEmit | ok |
| tsc build | ok |
| node --test (2431 tests, 2425 pass, 0 fail) | ok |
| every document under docs/setu-plan has exactly one owner (WP-136) | ok |
| docs/fleet/metrics.md matches the recorded trace (WP-139) | ok |
| diagnostic message style (docs/diagnostics/style-guide.md) | ok |
| catalogue E10xx/E20xx in sync with the code | ok |
| catalogue E30xx/E40xx in sync with the code | ok |
| catalogue E50xx/E60xx/E89xx/E9xxx/W10xx in sync with the code | ok |
| docs/benchmark/token-benchmark-real-program.md matches a run (A-10) | ok |
| byte-identical rebuild (dceffb8a7e7e025b68650cb17827aa9ff7e0c3e2d33f8b9c232da3938b7f8dea) | ok |

Result line: `VERIFY PASSED`, exit 0. Full gate run once on the shared branch head 1d3ae586 (the same
commit carries all 15 phase 4-5 packages below).

## Before / after evidence

- **Before:** worktree at base c856d4cb, the package's test file taken from 4de4c8ed, `npx tsc -p tsconfig.json` then `node --test dist/<test>.js`:
  tsc: `error TS2551: Property 'read_u16' does not exist on type 'Cursor'. Did you mean 'read_u8'?`; `node --test dist/tests/stdlib/io/typed-reads.test.js` -> exit 1, `# tests 3 / # pass 0 / # fail 3`, first failure `not ok 1 - typed reads: u16, u32, u64, f32, f64 read the expected value`.
- **After:** on ai/phase-4-5 @ 1d3ae586, `node --test dist/tests/.../typed-reads.test.js` -> exit 0, `# pass 3 / # fail 0`; also covered by the gate's `node --test` run (2431 tests, 2425 pass, 0 fail).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
