# Priority backlog — the first ten bounded work packages

Each is one branch, one gate (`bash tools/verify.sh` green on the branch and again on `main`),
one regression test. Ordered by the risk it retires (see `risk-register.md`).

| # | Work package | Why first | Acceptance test |
|---|---|---|---|
| A-01 | **DONE** — wire the exhaustiveness checker into `setuc check` — call `src/exhaustiveness/check.ts` from `analyzeSource`, report **E4031** for a non-exhaustive `match`, keep the SIR `match-lower` pass working | R-1, the product's core promise; the check already exists and is tested | `tests/typecheck/exhaustiveness-wired.test.ts`: `match c { C.Red => 1 }` on `enum C { Red, Blue }` → E4031 from `setuc check`; an exhaustive match is clean; `setuc run` refuses the program |
| A-02 | **DONE** — one front-end driver — `src/cli.ts:analyzeSource` calls `src/build/pipeline.ts:runFrontEnd` (or the reverse) | R-2, drift | a test that both entry points return the same diagnostics for the 200-case corpus |
| A-03 | **DONE** — version from one place — `setuc --version` reads the `package.json` version | R-3, cheap | a test that `SETUC_VERSION` equals `package.json` `version` |
| A-04 | **DONE** — trim the npm tarball — `files` drops `ops/` and `agents/` (or moves them to `docs/`) | R-6 | `npm pack --dry-run` in a test: no `ops/` entry; the CLI still runs from the tarball |
| A-05 | **DONE** — expose the emitters the toolchain check covers — `setuc build --target java|go|rust|…` for the 11 backends CI compiles | A-5, a user-facing gap | a test that `build --target java` emits and exits 0; unknown target still exits 2 |
| A-06 | **DONE** — wire the ownership + concurrency checks into `analyzeSource` (one package each) | R-1 | a fixture that reports the plan's code from `setuc check` |
| A-07 | **A-07a DONE** — `import "path" as name` works end to end on the JavaScript target (check clean, `run` prints 42, E3005/E3006/E3004 reported). **A-07b DONE** — the multi-module corpus: 5 cases under tests/fixtures/corpus/modules/, each checked clean and run on js | R-7 | tests/conformance/multi-module.test.ts |
| A-08 | **DONE** — a per-backend probe set: 3 fixtures per backend in `tools/check-backends.sh` (the first three of each backend's emit test), each compiled, run and compared with the JavaScript run | R-5 | the script loops over `probe_fixtures` per backend |
| A-09 | **DONE** — `setuc agent` or an honest label: the README module map marks every library-only row **library** | R-8 | tests/docs/readme-library-label.test.ts |
| A-10 | **DONE (part)** — a real-repository benchmark: the module summary on `bootstrap/lexer.setu` (632 lines) saves **62.8 %** (3,421 → 1,271 tokens), above the 55 % claim. `tools/gen-real-program-benchmark.mjs`, `--check` in the gate, `tests/benchmark/real-program.test.ts` | R-4 | done |

## Found while doing the first ten

| # | Work package | Why | Acceptance test |
|---|---|---|---|
| A-12 | **DONE** — `int / int` is integer division on every backend (the JavaScript and Python backends truncated nothing; the wasm bool print was the second half) | a wrong answer, found by the A-08 probes | tests/typecheck/int-division.test.ts; ari04-div expects 4 |

## Not in the first ten (recorded, not forgotten)

- the standard library (63 modules) — its own phase (P09 of the upgrade pack).
- `range`, `spawnExpr`, `handle` — in the plan's grammar, rejected by the parser.
- kotlin / dart / zig toolchains — need a download in CI.
- the 185 plan-only catalogue pages stay marked not implemented.

## From the 2026-12-27 outside audits (applied: the repair kit)

The ten packages of the repair kit are merged (`ops/runs/audit-2026-12-27-repair-kit.md`). The
audit's own "remaining failures" table is the next backlog:

| # | Finding | Fix |
|---|---|---|
| B-01 | **DONE** — a local `fn round` did not shadow the builtin on JavaScript (the emitter picked a builtin by spelling) | `HirCall.preludeCall`, set by the HIR lowering from the name-resolution binding; every emitter lowers only genuine prelude calls |
| B-02 | **DONE** — a function with a missing `return` prints `undefined` on all three targets | a function whose declared return type is not `unit` must return on every reachable path: `src/typecheck/check.ts` (`checkReturnsOnEveryPath`) reports the pass's existing E4003 at the body's closing brace, accepting `return`, `throw`, `panic`, a tail expression and a `while true` with no `break` (`tests/typecheck/missing-return.test.ts`) |
| B-03 | **DONE** — a trait impl's method signature is checked by name only (arity and types are not) | check arity, parameter and return types: `src/traits/table.ts` records each method's written signature (parameters, return type), `checkImpls` compares it and reports E3011 at the method (`tests/traits/impl-signature.test.ts`) |
| B-04 | **DONE** — `"abc".len()` and `sqrt(4.0)` failed on Python and TypeScript | typed prelude mappings in both backends (`__setu.*` / `globalThis.Math.*`), `__setu.len` counts UTF-16 units |
| B-05 | `round(2.5)` is 3 on JavaScript and 2 on Python | specify tie-breaking |
| B-06 | `1 / 0` is Infinity on JavaScript and ZeroDivisionError on Python | one runtime error contract |
| B-07 | **DONE** — `let Math = 1` then `9 / 2` crashed on JavaScript | the shim carries trunc/abs/round/… and reaches Math via `globalThis.Math` |
| B-08 | 49 of the 200 core cases are rejected by `setuc check` (E3001 ×25, E3008 ×10, E4030 ×8, …) | work through the groups; the audit lists them |
