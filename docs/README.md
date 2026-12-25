# Documentation index

Everything under `docs/`, in one place. The specification is `docs/setu-plan` — read it, never
edit it. The four folders beside it are the documentation that describes the compiler that exists
in this repository today.

| Folder | What is in it | Start with |
|---|---|---|
| [`setu-plan/`](setu-plan/INDEX.md) | The plan document set: the specification the compiler is built against. Read-only. | [Folder index](setu-plan/INDEX.md) |
| [`guides/`](guides/README.md) | How to use the compiler: the per-construct pitfalls, and the standard library's effects. | [Guides index](guides/README.md) |
| [`diagnostics/`](diagnostics/README.md) | The compiler's diagnostics: the per-family guide, the wording rules, the message catalogue and one generated page per code. | [Diagnostics index](diagnostics/README.md) |
| [`backends/`](backends/README.md) | The generated backend feature matrix: the five backends against the language features. | [Backends index](backends/README.md) |
| [`benchmark/`](benchmark/README.md) | The generated token benchmark report, as a page and as JSON. | [Benchmark report](benchmark/README.md) |

## What is checked, and where

`tools/verify.sh` is the gate; `.github/workflows/ci.yml` runs it on every push and pull request.

| Check | Tool | What it checks |
|---|---|---|
| Plan docs | `tools/check_docs.py` | Every link inside `docs/setu-plan` resolves, every index count is right, every page has an owner. |
| Docs outside the plan | `tools/check_docs_extra.py` (WP-145) | Every relative link in `docs/guides`, `docs/diagnostics`, `docs/backends` and `docs/benchmark` resolves, and every count a page states there matches the folder it counts. |
| Diagnostic wording | `tools/check-diagnostic-style.mjs` | The message tables follow the wording rules in [`diagnostics/style-guide.md`](diagnostics/style-guide.md), and `diagnostics/messages.md` is in sync with them. |
| Diagnostic catalogue | `tools/gen-diagnostic-catalogue.mjs`, `tools/gen-diagnostic-catalogue-e3-e4.mjs` | The generated `E*.md` pages are in sync with the compiler's record tables (`--check`). |
| Backend matrix | `tools/gen-backend-matrix.mjs` | [`backends/feature-matrix.md`](backends/feature-matrix.md) is in sync with the backends (`--check`). |
| Benchmark report | `tools/gen-benchmark-report.mjs` | [`benchmark/token-benchmark-v1.md`](benchmark/token-benchmark-v1.md) and its JSON are in sync with the measurements (`--check`). |

A link that is shown as code — `[link](target)` in backticks, as
[`diagnostics/style-guide.md`](diagnostics/style-guide.md) writes it — is not a link, and the
checker skips it.

## Counts today

- `docs/diagnostics` holds **111** generated code pages: E10xx 30, E20xx 40, E30xx 16, E40xx 25.
  `tools/gen-diagnostic-catalogue.mjs` writes 70 of them and
  `tools/gen-diagnostic-catalogue-e3-e4.mjs` writes the other 41.
- `docs/setu-plan/02-compiler/diagnostics` holds **320** diagnostic pages (the index excluded).

**Known drift.** [`diagnostics/README.md`](diagnostics/README.md) and
[`diagnostics/families.md`](diagnostics/families.md) say "113 pages today", and `families.md`
says 212 of the plan's 320 codes have no page here. The folder holds 111 pages, so 209 have
none. `tools/check_docs_extra.py` prints those three numbers as `count drift` on every run
rather than failing the gate, because those two pages belong to the diagnostics work packages
and not to WP-145. One-line fixes there clear the drift; `--strict` makes it fatal.
