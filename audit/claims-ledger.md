# Claims ledger — every public claim against the evidence

**Commit:** `479e515` (v0.0.2). Each row: the claim as published, the evidence found in the
checkout, the verdict, the correction. Reproduced with the commands named.

| # | Claim (where) | Evidence | Verdict | Correction |
|---|---|---|---|---|
| C-1 | "One source. Eighteen targets." (README, tagline) | 17 emitters in `src/backend/`; `BUILD_TARGETS = ["js","py","ts"]` (`src/build/targets.ts:40`); 11 of the 17 compile and run in CI (`.github/workflows/backends.yml`), 3 structural-only (kotlin, dart, zig) | **Misleading** — 17 emitters exist, "eighteen" counts the runtime or the plan's list | say "17 backends (3 emitters are structural-only)" |
| C-2 | "2,041 tests" (the pack's baseline; README before batch 1) | `npm test` → 2,244 tests, 2,238 pass, 6 skipped | **Stale, now corrected** | README says 2,244 |
| C-3 | "five backends" (the pack's baseline) | 17 emitters | **Stale, corrected** | README names 17 |
| C-4 | "`match` (exhaustiveness checked)" (README, docs/guides/overview) | `setuc check` on a non-exhaustive enum match → `ok (0 diagnostics)`. `src/exhaustiveness/check.ts` (E4031) is reachable only via `passes/match-lower.ts` | **False for the CLI** | say "exhaustiveness checker exists in the SIR `match-lower` pass, not in `setuc check`" — and wire it (backlog A-01) |
| C-5 | "effect check" in the pipeline | `src/effects/check.ts` is called by `analyzeSource` (`src/cli.ts:344`) | **True** | — |
| C-6 | "ownership / concurrency checks" (README module map) | `src/ownership/`, `src/concurrency/` are library-only (import walk) | **Misleading** — checks exist, no CLI path | say "libraries, not yet wired" |
| C-7 | "`setuc --version`" / package version | `setuc --version` prints `0.0.1`; `package.json` says `0.0.2`; `SETUC_VERSION` in `src/cli.ts:139` is stale | **Bug** | read the version from `package.json` (backlog A-02) |
| C-8 | "the JavaScript target is the one the conformance corpus runs" | conformance runner: js 200/200, py 200/200, ts compile-only (Node 20) | **Stale, corrected** | README says js and py both 200/200 |
| C-9 | "310 generated catalogue pages" / "185 plan codes without a page" | 495 pages: 310 from 40 record tables + 185 plan-only pages marked not implemented | **Stale, corrected** | README says 495 |
| C-10 | "150 work packages merged" | `python3 tools/ledger.py status` → 150/150 merged | **True** | — |
| C-11 | "2,210 linked pages" (plan) | `python3 tools/check_docs.py` → 2,210 files, 12,879 links, 0 broken | **True** | — |
| C-12 | "18 targets" in the plan's backends index | `docs/setu-plan/04-backends/INDEX.md` names 18; the compiler has 17 emitters | **Plan vs code** | the 18th is the runtime/plan-level target; the matrix says 17 |
| C-13 | "no runtime dependency" | `package.json` has only devDependencies (typescript, @types/node) | **True** | — |
| C-14 | "MIT licensed" | `LICENSE` MIT © 2026 Vivek Chaudhary; `licenseInfo` on GitHub = MIT | **True** | — |
| C-15 | token benchmark "43.6 %" (v1) | `docs/benchmark/token-benchmark-v1.md` generated from a real run: 4,442 → 2,506 tokens | **True, one mechanism** | v2 adds the other four (43.6 %, 78.6 %, −96.6 %, 19.2 %, 52.5 %) |
| C-16 | "55 % fewer tokens" (plan claim) | not settled by any of the five measurements; the report says so | **Unproven** | keep the plan claim labelled as the target |
| C-17 | "the agent runtime executes tools safely" (README module map) | `src/runtime/*` is a library, not reachable from the CLI; no tool is executed from a model response anywhere | **Not a shipped capability** | describe as a library |
| C-18 | "standard library" (README "What works today" does not claim it; the plan specifies 63 modules) | nothing in `src/` implements a stdlib module | **Planned** | README says so |
| C-19 | "`setuc explain` prints a module description" | ran: JSON with items and types | **True** | — |
| C-20 | "`setuc fmt` formats" | ran; idempotent over the corpus; three formatter bugs fixed in audit batch 4 | **True** | — |

## What the pack's own baseline got wrong (and is now stale)

`00_START_HERE/01-repository-evidence-and-scope.md` was written from the public page before this
work. It lists "2,041 tests", "five named backends", and the "five backends vs eighteen targets"
mismatch as the key audit item. Today: 2,244 tests, 17 emitters (11 compiled and run in CI),
3 structural-only. The mismatch that **remains** is C-1 (the word "eighteen") and C-4
(exhaustiveness).
