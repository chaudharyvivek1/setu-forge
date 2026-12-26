# Architecture findings

Ranked by user impact × likelihood ÷ repair cost. Each has a path and a reproduction.

## A-1 — `setuc --version` says 0.0.1 while the package is 0.0.2 (P1, cheap)  — **FIXED (A-03)**

`src/cli.ts:139` — `export const SETUC_VERSION = "0.0.1"`. `package.json` says `0.0.2`
(`release: v0.0.2` bumped the package, not the constant). `setuc --version` prints `0.0.1`.
**Fixed (A-03):** `SETUC_VERSION` is read from `package.json` at load time; a test pins them equal.

## A-2 — two front-end pipelines must stay in sync (P1)  — **FIXED (A-02)**

`src/cli.ts:333 analyzeSource` and `src/build/pipeline.ts:61 runFrontEnd` repeat the same six
steps (lex → parse → lowerCstToAst → resolveNames → checkDeclarations/checkExpressions →
checkEffects). Nothing in the CLI imports `src/build/`; only `src/benchmark/perf.ts` and the
tests do. A fix to one (e.g. wiring a new check) silently misses the other.
**Fixed (A-02):** `analyzeSource` and `emitSource` in `src/cli.ts` both call
`runFrontEnd` (`src/build/pipeline.ts`), which now also runs the exhaustiveness checker; a test
compares the two entry points over five sources.

## A-3 — the checks exist but the CLI never calls them (P0 for "no silent mistakes")  — **exhaustiveness FIXED (A-01); ownership + concurrency FIXED (A-06)**

A transitive import walk from `src/cli.ts`: **38 of 52 modules are library-only**. Reproduced:

```bash
printf 'enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1 }\n}\nprint(f(C.Blue))\n' > /tmp/ex.setu
node dist/src/cli.js check /tmp/ex.setu      # setuc check: ok (0 diagnostics)
node dist/src/cli.js run /tmp/ex.setu        # runs; prints what the js backend emits
```

`src/exhaustiveness/check.ts` (E4031) is reachable only through `passes/match-lower.ts`, i.e.
through `setuc sir --passes match-lower`. Same for `src/ownership/check.ts`,
`src/concurrency/check.ts`, `src/traits/resolve.ts`, `src/contracts/*`, `src/duplicates/*`,
`src/mono/*`, `src/closures/*`. The README's "exhaustiveness checked" was not true of the CLI.
**Fixed for exhaustiveness (A-01):** `analyzeSource` (`src/cli.ts`) now runs
`checkExhaustiveness(resolution.ast, expressions.types)`; a non-exhaustive match is **E4031** from
`setuc check`, an unreachable arm **W1006**. **A-06** wired the ownership checker (E60xx, e.g.
E6004 double move) and the concurrency checker (E61xx, e.g. E6010 lock order cycle) into
`runFrontEnd` as well. Traits and contracts remain library-only.

## A-4 — the npm tarball ships the ledger and the fleet registry (P2)  — **FIXED (A-04)**

`package.json files: [dist/src, grammar, agents, ops, README.md, LICENSE, CHANGELOG.md]` →
`npm pack --dry-run`: **747 files, 2.2 MB, 10.2 MB unpacked**, including `ops/workpackages.json`
(37.9 kB), `ops/verifies/*`, `agents/*` (1,017 registry rows). **Fixed (A-04):** `files` is now `dist/src`, `grammar`, `README.md`, `LICENSE`, `CHANGELOG.md` —
653 files, 9.7 MB unpacked (was 747 / 10.2 MB); a test asserts `ops` and `agents` are not shipped.

## A-5 — `setuc build --target` accepts 3 of the 17 emitters (P2)  — **FIXED (A-05)**

`src/build/targets.ts:40` — `BUILD_TARGETS = ["js","py","ts"]`. The other 14 emitters are real
and 11 of them compile and run in CI (`.github/workflows/backends.yml`), but a user cannot ask
for them. **Fixed (A-05):** `TARGETS` (CLI) and `BUILD_TARGETS` (driver) list all 17 emitters; the usage
names them; the backend matrix was regenerated to say so.

## A-6 — the diagnostics catalogue is larger than the compiler's record tables (P3, documented)

495 pages: 310 from 40 record tables, 185 plan-only pages marked *not implemented*. Honest, but
a reader must check the `Implemented` row. **Fix:** none needed; keep the `--check` gate.

## A-7 — the benchmark corpus is small and synthetic (P2)

`src/benchmark/taskset.ts` — 3 one-shot tasks for the token benchmark; `agent-task.ts` — 40 turns
on one workspace. No real-repository benchmark. **Fix:** a fourth measurement on a real port
(RagForge's numbers exist but live in the other repo).

## A-8 — the plan's own backends index says 18 targets, the code has 17 emitters (P3)

`docs/setu-plan/04-backends/INDEX.md` lists 18; `src/backend/` has 17 directories (+ `literals.ts`).
**Fix:** name the 18th (the runtime / host target) in the backends matrix.

## A-9 — `src/agents` is imported by `backend/js/emit.ts` only (P3)

`src/backend/js/emit.ts:208` imports `agents/check.js`; the agent *runtime* (`src/runtime/`,
`src/replay/`, `src/contextpack/`) has no CLI path. **Fix:** a `setuc agent` subcommand or an
honest "library" label.

## A-10 — no multi-module corpus (P2) — and `import` does not type-check (A-11)

`import "path" as name` parses and the import resolver exists (`src/frontend/import-resolver.ts`),
but the 200-case conformance corpus is single-file. **Fixed for the label** — see A-9. **Not fixed:** `import` does not type-check (A-11).

## A-11 — `import "path" as name` does not type-check (P1, found while starting A-07)

```setu
// math.setu:  pub fn double(x: int) -> int { return x * 2 }
// main.setu:  import "math" as m
//             print(m.double(21))
$ setuc check main.setu
main.setu:3:7: error[E4019]: Field access on a non-struct
```

The parser and the import resolver (`src/frontend/import-resolver.ts`) exist, but the type
checker never loads the imported module: `m.double` is treated as a field access on a non-struct.
A-07 (a multi-module corpus) is therefore blocked until the import path works end to end —
resolve the module's file, type-check its exports, bind them under the alias, and emit the
module reference in the JavaScript and Python backends.
