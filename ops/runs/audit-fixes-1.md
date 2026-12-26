# Audit fixes — batch 1 (from docs/audit/REPOSITORY_AUDIT.md)

**When:** 2026-12-26. **Gate:** 2,195 tests (2,189 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix | Commit |
|---|---|---|
| P1 — Python conformance 197/200 | `%` on ints lowers to a `__setu.mod` helper that truncates like JavaScript (`-7 % 3` → -1); a lambda with a block body and a nested if-expression are hoisted to helper `def`s. Core corpus: **js 200/200, py 200/200**, ts compile-only. | `ff91171` |
| P2 — `impl` / `agent` not emitted by the JS backend | `impl` methods become `__setu.method(P, "get", function (self) { … })` on the struct prototype; a `self`-less method is an associated function on the factory (`Point.origin()`) and type-checks; an `agent` block becomes a frozen module-level descriptor. Two agent error-corpus cases retired (226 → 224). | `6c49a03` |

## Still open (from the audit)

- 12 of 17 backends structural-check-only in CI
- token benchmark 43.6 % vs the 55 % claim
- 185 plan codes without a catalogue page
- no labelled `break`/`continue`; parameters assignable

# Audit fixes — batch 2

**When:** 2026-12-26. **Gate:** 2,207 tests (2,201 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| P2 — 185 plan codes had no catalogue page | the catalogue generator reads the plan's pages and writes the missing 185, each marked **not implemented in this compiler**; the catalogue is 310 → **495 pages**, every plan code has a page, `--check` in the gate |
| P2 — no labelled `break`/`continue` | `outer: for …` / `outer: while …` with `break outer` and `continue outer`; E3020 "Label not found" and E3021 "Duplicate label" (the plan's codes); emitted by the JS backend |

## Still open (from the audit)

- 12 of 17 backends structural-check-only in CI
- token benchmark 43.6 % vs the 55 % claim
- parameters assignable; `mut self` does not parse

# Audit fixes — batch 3

**When:** 2026-12-26. **Gate:** 2,227 tests (2,221 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| P2 — token benchmark measured one mechanism of five | a generated **v2 report** (`docs/benchmark/token-benchmark-v2.md`) beside v1: 43.6 % for the module summary on the three v1 tasks and **78.6 %** for the 40-turn agent task (17,382 → 3,719 tokens); a five-mechanism coverage table says plainly that three mechanisms (pack hash cache, structured diagnostics, compact grammar) are not measured |
| P3 — a function parameter is assignable | `mut` parameters parse (`mut self: P`, `mut x: int`); a plain parameter is immutable and assigning to it is **E4026**; `mut self` still binds the receiver and mutates it. The plan is silent on `mut` parameters, so this is the smallest honest form and the grammar file is not updated |

## Still open (from the audit)

- 12 of 17 backends structural-check-only in CI
- 3 of the plan's 5 token mechanisms unmeasured; the 55 % claim is not marked met
- grammar file (grammar/setu.ebnf) does not yet show `mut` parameters or loop labels

# Audit fixes — batch 4

**When:** 2026-12-26. **Gate:** 2,235 tests (2,229 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| P3 — `grammar/setu.ebnf` stale | the grammar now has `mut` parameters (`param = [ 'mut' ] ident [ ':' type ]`), loop labels (`forStmt = [ label ':' ] 'for' …`), `break`/`continue` statements (labelled and not), `let mut`, `if let`; `src/frontend/grammar.ts` regenerated from it (103 rules) |
| P3 — formatter bug `print(- -8)` → `print(--8)` | fixed (a `KEEP_APART` set in `needsSpace`) |
| P3 — formatter bug `print(f(1)? ?)` → `print(f(1)??)` | fixed: `??` is a different token kind, so the formatted file no longer lexed. Same root cause, same fix |
| P3 — `setuc fmt --check` exited 1 with an empty diff on a missing final newline | `renderFormatDiff` now emits a git-style hunk with `\ No newline at end of file` |

Checked and fine over the 484-file corpus: fmt idempotence (295/295 clean files), meaning preserved
(emitted JS and printed output identical), `--check`/`--write` exit codes, JSON and SARIF shape on
484/484, `explain`, `build --out`, `sir --verify`, usage errors exit 2, no uncaught exceptions.

## Still open (from the audit)

- 12 of 17 backends structural-check-only in CI
- 3 of the plan's 5 token mechanisms unmeasured
- grammar gaps that need a plan-page edit: bitwise/shift operators are not in the `@prec` table;
  no productions for member access, index and `?` postfix; no assignment production; `catchClause`
  in GRAM-017 says a typed catch the parser rejects; `range`, `spawnExpr`, `handle` are described
  but rejected

# Audit fixes — batch 5

**When:** 2026-12-26. **Gate:** 2,240 tests (2,234 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| P3 — grammar `@prec` table lacked the bitwise/shift operators; no member/index/`?`/assignment productions; `catchClause` disagreed with the parser; `range`/`spawnExpr`/`handle` described but rejected | a second `@prec` block in the support section carries the parser's real precedence (`<< >> >>>` and `& ^ |` added), support productions for member access, index, `?` postfix and assignment, a `catchClause` that matches the parser, and a note that the three unimplemented forms are not accepted; `grammar.ts` regenerated, `tools/gen_grammar.py` learned the second table |
| P3 — differential fuzz sweep | ~7,000 generated programs compared on js and py: **no backend bug**; the stale `%` exclusion is gone (the generator writes `%` again and both targets truncate the same way), the `ints past 2^53` exclusion is kept — a computed int can pass 2^53 about once in 15,000 programs |

The fuzz sweep also found one legitimate divergence class worth knowing: `ints past 2^53` is
reachable from the shipped generator through nested function calls (seed 68890).

# Audit fixes — batch 6

**When:** 2026-12-26. **Gate:** 2,242 tests (2,236 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| P1 — 12 of 17 backends structural-check-only | `tools/check-backends.sh` + `.github/workflows/backends.yml`: for the six backends whose toolchain is on GitHub's `ubuntu-latest` image (java, go, rust, cs, php, ruby) the emitted probe is compiled and run with the real toolchain and its stdout compared with the JavaScript run; a missing toolchain is a clean `skip`. The other six stay structural-only. |
| P2 — 3 of 5 token mechanisms unmeasured | the **structured diagnostics** mechanism is measured, and the result is **negative**: `setuc check --format json` is 96.6 % more tokens than the text render over the 204 failing corpus programs (28,946 → 56,922). The report says so; the plan's 45 % is about repair *turns*, which nothing here counts. Two mechanisms remain unmeasured: pack hash cache, compact grammar. |

The toolchain check skips in this sandbox (no JDK, Go, Rust, .NET, PHP or Ruby here) — the first
real compile is the new workflow on the GitHub runner.

## What the new toolchain CI found on its first run

The `backends` workflow compiled the probes with real toolchains for the first time:

- **C# — a real emitter bug**: `var total = 0L;` inferred `long`, then `total = SetuRuntime.add(total, i)`
  returned `object?` → `CS0266: Cannot implicitly convert type 'object' to 'long'`. Locals are now
  declared `object?`, and the pinned snippets in `tests/backend/cs-emit.test.ts` follow.
- **Go — a check-script bug**: the generated `go.mod` pinned `go 1.16` while the shim uses `any`
  (go1.18+). Raised to `go 1.21`.

After both: **java, go, rust, cs, php, ruby all compile, run and print what the JavaScript backend
prints** — on every push and pull request.

# Documentation sweep (after audit batch 6)

Every page was checked against the compiler as it stands at 2,242 tests:

- **README** and **docs/guides/overview.md**: the test count (2,242, 6 skipped — the JDK-only Java
  runtime cases), the backend coverage (six compiled and run in CI: java, go, rust, cs, php, ruby;
  eight structural-only: cpp, swift, kotlin, wasm, sql, lua, dart, zig), the conformance line
  (js and py both 200/200), the catalogue line (every plan code has a page; 185 are marked not
  implemented), the grammar caveat and the three token-benchmark numbers.
- **docs/guides/pitfalls.md**: the `let`/`const` entry now describes **E4026** (it still described
  the old silent check + run-time `TypeError`), the loops entry now describes labelled loops
  (`outer: for …`, `break outer`, `E3020`/`E3021`) instead of calling them a gap, and the summary
  table follows both.
- **docs/audit/REPOSITORY_AUDIT.md** and **ops/runs/final-report.md**: the current test count and
  the backend-coverage sentence.
- **A bug found while checking the guide's own claim**: a module-level `const` binding was not
  recorded as immutable, so `const x = 1` followed by `x = 2` passed `setuc check` and then failed
  at run time with `TypeError: Assignment to constant variable`. `constDecl` now marks the binding
  immutable → E4026, with an assertion in `tests/typecheck/immutable.test.ts`.

# Audit fixes — batch 7

**When:** 2026-12-26. **Gate:** 2,243 tests (2,237 pass, 6 skipped), VERIFY PASSED.

| Finding | Fix |
|---|---|
| the plan's own GRAM pages described the old shapes | **the plan pages were updated** (the user authorised it): GRAM-012's precedence table now has the parser's 15 levels (shift > relational > equality, `& ^ |`, unary `+`, `??` above `|>`); GRAM-003 gained `member`, `index`, postfix `?` and `assign`; GRAM-004 gained `break`/`continue` and labelled `for`/`while`; GRAM-005 gained `mut` parameters; GRAM-017's `catchClause` now matches the parser. The grammar's `@support` addendum folded back into the plan pages; `src/frontend/grammar.ts` regenerated (107 rules, one `@prec` table). `range`, `spawnExpr`, `handle` stay as the plan's forward spec (no page claims they are implemented). |
| 8 backends structural-only | the toolchain check now covers **11** backends: the six from batch 6 plus cpp (g++), swift (swiftc), lua (lua5.4), wasm (wat2wasm + a node host) and sql (sqlite3 accepts every statement). `backends.yml` installs lua5.4, wabt, sqlite3 and g++. kotlin, dart, zig need a toolchain the image does not carry. |

The toolchain check still skips cleanly here (11 `skip` lines, exit 0); the first real compile of
cpp and swift is the runner.

## What the extended toolchain CI found on its first run

- **swift**: the probe linked with `undefined reference to symbol 'round'` — the emitted shim calls
  libm (`round`/`floor`/`ceil`) and Linux does not pull libm in by itself. The check now links
  `-lm`. (A check-script bug, not an emitter bug.)
- cpp (g++), lua (lua5.4), wasm (wat2wasm + a node host) and sql (sqlite3) passed on the first run.

Result on the runner: **java, go, rust, cs, php, ruby, cpp, swift, lua, wasm, sql all `ok`** — 11 of
the 17 backends compile, run and print what the JavaScript backend prints on every push.

# Audit fixes — batch 8: the last two token mechanisms

**When:** 2026-12-26. **Gate:** 2,244 tests (2,238 pass, 6 skipped), VERIFY PASSED.

The v2 report now measures all five of the plan's token-economy mechanisms — the coverage table
reads **"Not measured at all (0 of 5): none"**.

| Mechanism | Measurement |
|---|---|
| Module summary (v1, 3 one-shot tasks) | 4,442 → 2,506 tokens = **43.6 %** |
| 40-turn agent task | 17,382 → 3,719 tokens = **78.6 %** |
| Structured diagnostics | 28,946 → 56,922 = **−96.6 %** (the JSON is larger — a negative result) |
| **Pack hash cache** | 4 of the 40 model calls repeat a pack hash (**10.0 %**, the plan says 30 %), saving 714 of 3,719 pack tokens (**19.2 %**) under the rule that a repeated hash costs nothing |
| **Compact grammar** | `grammar/setu.ebnf` 2,479 tokens vs a compact summary derived from it 1,178 tokens = **52.5 %** fewer |

Assumptions stated in the report: the cache measurement models a reused answer as free (no real
cache exists yet and its correctness is untested); the compact-grammar comparison is the full
`.ebnf` against a one-line-per-production summary, not the plan's compiled-source claim. None of
the five reproduces the claim's "40-turn task writing three targets by hand".

# Closing status after batch 8

Every finding the audit recorded is now closed or honestly recorded as a limit:

| Audit finding | Status |
|---|---|
| P1 Python conformance 197/200 | fixed — 200/200 (batch 1) |
| P1 12 of 17 backends structural-only | fixed for 9 more — 11 of 17 compile and run in CI (batches 6, 7) |
| P2 `impl` / `agent` not emitted | fixed (batch 1) |
| P2 token benchmark measured one mechanism | fixed — 5 of 5 measured (batches 3, 6, 8) |
| P2 185 plan codes had no catalogue page | fixed — 495 pages, every plan code covered (batch 2) |
| P2 no labelled `break`/`continue` | fixed (batch 2) |
| P3 grammar stale | fixed — plan pages updated, grammar regenerated (batches 4, 5, 7) |
| P3 formatter bugs | three fixed (batch 4) |
| P3 `mut` parameters | fixed (batch 3) |
| P3 `const` not immutable | fixed (batch 7) |
| P3 C# CS0266, Swift `-lm` | fixed (batches 6, 7) |

## What is open now (all recorded, none blocking)

- **3 of 17 backends** (kotlin, dart, zig) stay structural-only — the runner image carries no
  toolchain for them and the check adds no download.
- **the standard library** (63 modules) is specified and not implemented; `std.math` exists only
  as builtin functions.
- **185 plan codes** have a catalogue page marked *not implemented*.
- **`range`, `spawnExpr`, `handle`** are in the plan's grammar and rejected by the parser.
- **the 55 % claim** is not settled by the five measured figures (each measures one mechanism, and
  none reproduces "40 turns writing three targets by hand").
- **the plan's compiled-source claim** for the compact grammar is not the figure measured.
- **`mut self` in a trait signature** is untested.
