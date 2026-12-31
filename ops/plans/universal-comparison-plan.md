# Universal comparison and Setu positioning — the plan

**Created:** 2026-12-31
**Status:** phases 1–6 done; 7–8 pending
**Why:** the site and the docs describe Setu, but nothing puts it beside the languages,
frameworks and platforms people actually use. This plan builds that comparison as a
document set on the website, keeps every claim checkable, and turns the gaps it finds into
bugs and fixes.

## The rules this plan runs on

1. **Truth about Setu first.** A claim about Setu comes from the code, the tests, the CLI or a
   generated artefact — never from the plan. Setu is experimental: 17 emitters, 4 evidence levels
   (runtime-verified, compile-only, toolchain-checked, structural-only), no `std.*` modules yet,
   no package manager, no FFI. Every comparison page states that where it matters.
2. **Truth about other languages.** Statements about another language are the well-known,
   uncontested facts (what it runs on, its type system, its memory model, its typical use). No
   benchmark numbers are invented and no popularity figures are quoted without a date.
3. **"Better" is a claim with a scope.** A comparison says where Setu is ahead (evidence), where
   it is behind (evidence), and where it is not comparable yet (no evidence). A page never ends
   with "Setu is better than X" — it ends with what Setu does today, what it does not, and what
   would be needed.
4. **No comparison without a probe.** Where the comparison says "Setu can do X", a Setu program
   that does X is in the page and checks clean with `setuc check`. Where it says "Setu cannot do
   X yet", the compiler reports a diagnostic — and that diagnostic is the bug-fix queue.
5. **The site is generated.** Every page is a markdown file directly under `docs/compare/` (the site builder walks two levels), rebuilt by
   `node docs/site/build.mjs`, checked by `node tools/check_site.mjs` and `bash tools/verify.sh`.

## Document inventory

| Group | Files | What each page holds |
|---|---:|---|
| `docs/compare/index.md` | 1 | the hub: the method, the evidence levels, the reading order |
| `docs/compare/<lang>.md` | 32 | one language each: how it runs, type system, memory model, security model, ecosystem (web / backend / DB / deployment), strengths, weaknesses, how Setu relates (what it emits today, evidence level, gaps) |
| `docs/compare/domain-<name>.md` | 10 | frontend, backend and APIs, databases, deployment, server management, data and analytics, security, systems and embedded, browser and WASM, AI and agents |
| `docs/compare/compiler-<topic>.md` | 10 | how setuc works: the pipeline, the type system, effects, ownership, concurrency, contracts, SIR and the verifier, the passes, the 17 backends, choosing a target |
| `docs/compare/integration-<topic>.md` | 5 | emitting to a target, importing modules, FFI (not implemented), calling Setu from other languages, mixing a Setu module into an existing project |
| `docs/compare/evidence.md` | 1 | the claims ledger: every "Setu can / cannot" claim, the command that proves it, the date |

Languages (32): JavaScript, TypeScript, Python, Java, Go, Rust, C#, C++, C, Swift, Kotlin, Dart,
Zig, Ruby, PHP, Lua, SQL, WebAssembly, Scala, Elixir, Erlang, Julia, R, Bash, PowerShell, Haskell,
OCaml, Clojure, Perl, Fortran, Solidity, Nim.

## Phases

| Phase | Work | Output | Check |
|---|---|---|---|
| **1** | Comparison hub + the first language pages (JavaScript, Python, TypeScript) + the page template | `docs/compare/index.md`, 3 language pages (`javascript.md`, `python.md`, `typescript.md`) | every Setu claim probed; `check_site.mjs` |
| **2** | The rest of the 32 language pages | 29 pages | same |
| **3** | Domain pages (frontend, backend/API, DB, deployment, server, data, security, systems, browser, AI) | 10 pages | same |
| **4** | Compiler pages (pipeline, types, effects, ownership, concurrency, contracts, SIR + verifier, passes, backends, choosing a target) | 10 pages | same |
| **5** | Integration pages (emit, import, FFI, calling Setu, mixing) | 5 pages | same |
| **6** | Evidence ledger: every Setu claim → the command that proves it | 1 page | re-runnable |
| **7** | Bug hunt from the probes: every "Setu cannot X" that should work becomes an issue and a fix | fixes + tests | `bash tools/verify.sh` |
| **8** | Publish: sidebar group "Compare", search entries, sitemap, README and CHANGELOG | site rebuilt | `VERIFY PASSED` |

## What the pages must not do

- They must not repeat marketing claims ("mother of all languages", "better than Rust") — the
  site's own rule is that a claim the code does not support is not published.
- They must not state a number about Setu that the repository does not hold at build time.
- They must not compare Setu with a language on a feature the comparison page itself shows Setu
  does not have.

## The first three pages (phase 1)

Each page follows the same sections:

1. **What it is** — one paragraph.
2. **How it runs** — compiled / interpreted / VM / JIT, memory model, concurrency model.
3. **Security model** — memory safety, the classic vulnerability classes, what the language does
   and does not prevent.
4. **Ecosystem** — web frontend, backend and API, databases, deployment, testing.
5. **Strengths / weaknesses** — the honest list.
6. **Setu beside it** — what `setuc` emits for this target today (evidence level from
   `src/build/capabilities.ts`), which constructs emit, which report a diagnostic, and what Setu
   has no answer for yet.
7. **A probe** — a small Setu program that checks clean, and the command that runs it.

## Phase 7 findings (probes that found a gap)

The probes written for the comparison pages turned up these gaps. Each is a real difference
between what the specification says and what the compiler does today:

| Finding | Evidence | Status |
|---|---|---|
| `float(x)` — the specified int → float conversion (`primitive-types.md`: "int to float needs float(x); the conversion is explicit and total") | `let x = float(3)` → `E4018 Cannot call a non-function` | open |
| `int(f)` — the reverse conversion | `let i = int(f)` on a float → `E4018` | open |
| `.push` on a list — named in the stdlib collections complexity table (`03-stdlib/collections.md`), not in the language reference | `xs.push(3)` → `E4019 Field access on a non-struct` | open — needs a language-reference entry first |
| No `std.*` modules, no FFI, no package manager | see the [integration pages](docs/compare/integration-ffi.md) | by design, recorded on every page |

`Some` / `None` / `Ok` / `Err` were on this list too — fixed in PR #94: the constructors are
now prelude items and the type checker types them and their methods.
