# Repository audit — Setu Forge

**When:** 2026-12-26. **Commit audited:** `34f1d0c` (main, clean working tree).
**Method:** every finding below was reproduced in a checkout of `main` with `npm run build`,
`npm test`, `bash tools/verify.sh` and the CLI. Nothing here is inferred from documentation.

**Verdict:** the gate is green (2,169 tests at the audit; **2,244** after the seven fix batches —
2,238 pass, 6 skipped, 0 fail; `VERIFY PASSED`), and
the repository is in good shape: 150/150 plan work packages plus nine gap-closure packages, 17
backend emitters, a verified SIR, and a documentation set that is checked against the code by
four generators. There is **no P0 finding**. What is left is honesty about what is not built and
three concrete Python conformance failures.

## 1. Executive summary

- The compiler is real and works end to end on the JavaScript target: `setuc check`, `build`,
  `run`, `explain`, `fmt`, `sir`, `ledger` all run against the checkout.
- The **JavaScript** backend is the one the conformance corpus runs: 200/200 core cases pass.
  Python passes 197/200 (3 real failures, §4.1). TypeScript is compile-only on Node 20.
- 3 of the 17 emitters are structural-check-only (kotlin, dart, zig): no toolchain in CI, so no
  output is executed. The other 14 are compiled and run by `.github/workflows/backends.yml` (11 of
  them) or the conformance corpus (js, py, ts).
- The standard library is specified (63 modules) and **not implemented** — documented as such in
  the README and in `docs/guides/stdlib-effects.md`.
- `impl` methods and `agent` blocks parse and type-check, but the JavaScript backend reports
  `E8901` and does not emit them (§4.2).
- The token benchmark measures **43.6 %** saving against the plan's 55 % claim; the report says
  so itself (§4.3).

## 2. Architecture map

| Stage | Files |
|---|---|
| CLI | `src/cli.ts` — `run(argv, io)`; subcommands `check`, `build`, `run`, `explain`, `fmt`, `sir`, `ledger` |
| front end | `src/frontend/{lexer,parser,cst,ast,cst-to-ast,name-resolution,import-resolver,formatter}.ts` |
| types | `src/types/{type,unify,render}.ts`, `src/typecheck/{check,infer,decls,env,diagnostics}.ts` |
| checks | `src/exhaustiveness/`, `src/traits/`, `src/option-result/`, `src/effects/`, `src/contracts/`, `src/ownership/`, `src/concurrency/`, `src/duplicates/` |
| IR | `src/hir/{hir,lower}.ts`; `src/sir/{instructions,text,verify,lower}.ts` (84 opcodes, textual form, verifier) |
| passes | `src/passes/{const-fold,cse,dce,drop,match-lower,escape,loop-opt,inline}.ts`; `src/mono/`, `src/closures/` |
| backends | `src/backend/{js,py,ts,java,go,rust,cs,cpp,swift,kotlin,wasm,sql,php,ruby,lua,dart,zig}/` |
| agent language | `src/agents/` (blocks, tools, prompts, LLM calls), `src/tasks/`, `src/async/`, `src/handlers/` |
| agent runtime | `src/runtime/` (scheduler, handoff queue, trace, policy, memory store), `src/contextpack/`, `src/replay/`, `src/postmortem/` |
| tooling | `src/lsp/`, `src/summary/`, `src/sourcemap/`, `src/incremental/`, `src/build/`, `src/diagnostics/` |
| verification | `src/conformance/`, `src/fuzz/`, `src/mutation/`, `src/proofs/`, `src/modelcheck/`, `src/costmodel/`, `src/benchmark/` |
| long-task | `src/ledger/`, `src/checkpoint/`, `src/gates/`, `src/assumptions/`, `src/constraints/`, `src/atomic/`, `src/budget/`, `src/handoff/`, `src/selfcheck/` |
| gate | `tools/verify.sh`; `.github/workflows/ci.yml` runs it on every push and PR |

## 3. Capability matrix

| Capability | Status | Evidence |
|---|---|---|
| lexer → parser → CST → AST → names → types → effects → HIR | shipped, tested | `npm test`; 2,244 tests |
| HIR → SIR lowering, SIR verifier, 8 SIR passes | shipped, tested | `setuc sir examples/hello.setu --passes const-fold,cse,dce` verifies |
| JavaScript backend | shipped — 200/200 core conformance | `src/conformance/multi-target.ts` run on `tests/fixtures/corpus/core` |
| Python backend | partial — 197/200 | §4.1 |
| TypeScript backend | compile-only on Node 20 (cannot execute TS) | multi-target report: 200 skipped, reason recorded |
| 14 other emitters (java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig) | six compiled and run in CI (java, go, rust, cs, php, ruby); eight structural only | `docs/backends/feature-matrix.md` (12 features × 17 backends) and `.github/workflows/backends.yml` |
| `setuc check --format json\|sarif` | shipped | `src/diagnostics/json.ts`, `sari.ts` |
| formatter (`fmt`), `explain`, `sir`, `ledger` | shipped | CLI help; tests |
| LSP server | implemented (library) | `src/lsp/server.ts`: initialize, didOpen, hover, definition, references, codeActions |
| incremental build, source maps, module summary | implemented (library) | `src/incremental/`, `src/sourcemap/`, `src/summary/` |
| effects, contracts, exhaustiveness, ownership, concurrency checks | shipped | `src/effects/`, `src/contracts/`, `src/exhaustiveness/`, `src/ownership/`, `src/concurrency/` |
| `impl` methods, `agent` blocks in emitted code | **not emitted** | §4.2 |
| standard library (63 modules) | planned only | `docs/guides/stdlib-effects.md`; nothing in `src/` |
| token benchmark | measured, one mechanism | 43.6 % (§4.3) |
| long-task and agent benchmarks | implemented | `src/benchmark/long-task.ts` (200 steps), `agent-task.ts` (40 turns) |

## 4. Findings

### P1 — Python conformance: 3 of 200 core cases fail  — **FIXED** (commit `ff91171`)

**Evidence.** Running the multi-target runner over `tests/fixtures/corpus/core` gives
`js 200/200`, `py 197/200`, `ts` compile-only. The three Python failures:

| Case | Failure |
|---|---|
| `ari17-mod-neg` | stdout differs: expected `-1`, got `2` — Python's `%` is floored, JavaScript's truncates |
| `fn18-lambda-block` | compile failed: `E8972` (construct not emitted by the Python backend) |
| `if07-if-expr-nested` | compile failed: `E8972` |

**Reproduce.** `node --input-type=module -e "import {runMultiTargetDirectory} from
'./dist/src/conformance/multi-target.js'; console.log(runMultiTargetDirectory('tests/fixtures/corpus/core').results.filter(r=>r.status==='fail').map(r=>r.id))"`

**Suggested fix.** Lower `%` in the Python backend to a truncated-remainder helper (or
`math.fmod` for floats); emit a lambda with a block body and a nested if-expression.

**Fixed.** `%` on ints lowers to a `__setu.mod` helper that truncates like JavaScript; a lambda
with a block body and a nested if-expression are hoisted to helper `def`s. The core corpus is now
**js 200/200, py 200/200**, ts compile-only.

### P1 — 12 of 17 backends are structural-check-only  — **FIXED** for 9 of them (toolchain CI)

**Evidence.** Only `js`, `py` and `ts` are `BUILD_TARGETS` (`src/build/targets.ts:40`); the
multi-target runner can execute only js and py here (no JDK, no Go, no Rust toolchain in CI).
The feature matrix cells are probes of the emitters' text, not runs.

**Impact.** The README's "17 targets" is true as emitters, not as verified execution. The
matrix and the README say so, but the claim is easy to over-read.

**Suggested fix.** Add per-toolchain CI jobs where a runner image has the toolchain (the Rust
compile subtest already runs on GitHub's runner); otherwise keep the wording "emitters".

**Fixed for 11 of the 17.** `tools/check-backends.sh` emits, compiles and runs a probe for every
backend whose toolchain the runner has or can install — java, go, rust, cs, php, ruby, and now
cpp (g++), swift (swiftc), lua (lua5.4), wasm (wat2wasm + a node host) and sql (sqlite3 parses
every statement) — and compares stdout with the JavaScript run; a missing toolchain is a clean
`skip`. `.github/workflows/backends.yml` installs lua5.4, wabt, sqlite3 and g++ and runs it on
every push and pull request. kotlin, dart and zig need a toolchain the image does not carry and
stay structural-only.

### P2 — `impl` methods and `agent` blocks are not emitted by the JavaScript backend  — **FIXED** (commit `6c49a03`)

**Evidence.** `node dist/src/cli.js build tests/fixtures/agents/ok-agent.setu --target js` →
`E8901 Declaration not emitted by the JavaScript backend yet` at the `agent` block; the same for
`impl` and `trait`.

**Suggested fix.** Emit `impl` as methods on the struct object; emit an `agent` block as a
module-level descriptor object plus its `task` functions.

**Fixed.** A method becomes `__setu.method(P, "get", function (self) { … })` on the struct
prototype; a `self`-less method is an associated function on the factory (`Point.origin()`), and
the checker records it so that call type-checks. An `agent` block becomes a frozen module-level
descriptor `__setu.agent(name, { tools, budget, tasks, fns })`. Two agent error-corpus cases are
retired (226 → 224); `E8901` stays for what still cannot be expressed.

### P2 — the token benchmark measures one mechanism of five  — **FIXED** (five of five measured)

**Evidence.** `docs/benchmark/token-benchmark-v1.md`: 4,442 → 2,506 tokens on three tasks
(43.6 %) against the plan's 55 % whole-task claim. The report states the caveat itself.

**Suggested fix.** None needed for honesty; extend the benchmark to the full 40-turn task
(`src/benchmark/agent-task.ts` exists) and report both numbers.

**Partly fixed.** `docs/benchmark/token-benchmark-v2.md` (generated by
`tools/gen-benchmark-report.mjs`) now reports both: 43.6 % for the module summary on the three
v1 tasks and **78.6 %** for the 40-turn agent task (17,382 → 3,719 tokens). It also tabulates the
plan's five mechanisms and says plainly which are measured. A third measurement was added: the
**structured diagnostics** mechanism is a *negative* result — `setuc check --format json` is
96.6 % **more** tokens than the text render over the 204 failing corpus programs (29,018 →
57,042 — one diagnostic more than at first, after E4031 was wired into `setuc check`), because the document repeats the field names and spans on every diagnostic.

The last two are measured too, so the table reads "Not measured at all (0 of 5)": the **pack hash
cache** — 4 of the 40 model calls of the 40-turn task repeat a pack hash (10.0 %, the plan says
30 %), saving 714 of 3,719 pack tokens (19.2 %) under the rule that a repeated hash costs
nothing — and the **compact grammar** — 2,479 tokens of `grammar/setu.ebnf` against 1,178 tokens
of a compact summary derived from it (52.5 % fewer). The cache measurement assumes a reused
answer is correct; no real cache exists yet.

### P2 — 185 plan codes have no catalogue page  — **FIXED**

**Evidence.** `docs/diagnostics` holds 310 generated pages; the plan defines 320 codes, and 185
of those have no page (mostly E41xx, E70xx, E80xx and parts of other families). The catalogue
generator covers every code the compiler actually defines.

**Suggested fix.** Generate "not implemented" pages for the remaining plan codes from the plan's
own pages, the way the E10xx–E40xx pages are generated.

**Fixed.** The catalogue generator now reads the plan's own pages and writes the 185 missing
pages, each marked **not implemented in this compiler**; the catalogue is 310 → **495 pages** and
every plan code has a page.

### P2 — the language has no labelled `break`/`continue`  — **FIXED**

**Evidence.** `break outer` is `E2001`; the grammar has no label production.

**Fixed.** `outer: for …` / `outer: while …` with `break outer` and `continue outer` parse,
type-check (E3020 "Label not found", E3021 "Duplicate label" — the plan's codes) and emit in the
JavaScript backend. GRAM-004 defines no label production, so labels on `for`/`while` are the
implemented form.

### P3 — smaller items

- ~~A function parameter is assignable~~ — **FIXED**: `mut` parameters parse (`mut self: P`,
  `mut x: int`); a plain parameter is immutable and assigning to it is E4026. The plan is silent
  on `mut` parameters (GRAM-005 gives `param = ident [ ':' type ]`), so this is the smallest
  honest form; the grammar file is not updated.
- GitHub's community profile does not detect `.github/ISSUE_TEMPLATE/` (health 85 %), although
  the templates are present.
- `npm pack` publishes 747 files / 10.2 MB unpacked: `files` includes `ops/` and `agents/`
  (the ledger and the registry). Fine if intentional; trim if the package should be only the
  compiler.
- 14 `TODO` strings in `src/` are benchmark check names, not unfinished work.
- ~~`grammar/setu.ebnf` was stale~~ — **FIXED**: `mut` parameters, loop labels and
  `break`/`continue` are in the grammar; `src/frontend/grammar.ts` regenerated (103 rules).
- **Formatter bugs found in the audit sweep and fixed**: `print(- -8)` became `print(--8)` and
  `print(f(1)? ?)` became `print(f(1)??)` (a different token, so the file stopped parsing);
  `setuc fmt --check` exited 1 with an empty diff when only a final newline was missing.

## 5. Roadmap

**30 days** — fix the three Python conformance cases; add the truncated-mod helper and the two
missing Python constructs; regenerate the multi-target report in the docs.

**60 days** — emit `impl` and `agent` blocks on the JavaScript backend (the largest remaining
language gap); add toolchain CI jobs for the backends whose runners already have the toolchain.

**90 days** — generate the remaining 185 catalogue pages; implement the first stdlib modules
(`std.math` prelude already exists as builtins) and mark each one in
`docs/guides/stdlib-effects.md`.

## 6. Do not build yet

- Do not claim an 18th target or a stdlib module without an emitter or implementation.
- Do not extend the benchmark claim past what is measured.
- Do not wire the SIR passes into the default `setuc build` path until the per-backend
  conformance covers more than JavaScript.

## 7. Verification commands and results

| Command | Result |
|---|---|
| `npm run build` | clean |
| `npm test` | 2,244 tests — 2,238 pass, 6 skipped, 0 fail |
| `bash tools/verify.sh` | VERIFY PASSED (typecheck, build, tests, docs, determinism) |
| multi-target over `tests/fixtures/corpus/core` | js 200/200, py 197/200, ts compile-only |
| `node dist/src/cli.js build tests/fixtures/agents/ok-agent.setu --target js` | E8901 (agent not emitted) |
| `npm pack --dry-run` | 747 files, 2.2 MB tarball, 10.2 MB unpacked |
