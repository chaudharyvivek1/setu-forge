# Documentation index

Everything under `docs/`, in one place. The specification is `docs/setu-plan` — read it, never
edit it. The folders beside it are the documentation that describes the compiler that exists
in this repository today.

| Folder | What is in it | Start with |
|---|---|---|
| [`setu-plan/`](setu-plan/INDEX.md) | The plan document set: the specification the compiler is built against. Read-only. | [Folder index](setu-plan/INDEX.md) |
| [`guides/`](guides/README.md) | How to use the compiler: the per-construct pitfalls, and the standard library's effects. | [Guides index](guides/README.md) |
| [`diagnostics/`](diagnostics/README.md) | The compiler's diagnostics: the per-family guide, the wording rules, the message catalogue and one generated page per code. | [Diagnostics index](diagnostics/README.md) |
| [`backends/`](backends/README.md) | The generated backend feature matrix: the backends against the language features. | [Backends index](backends/README.md) |
| [`benchmark/`](benchmark/README.md) | The generated token benchmark report, as a page and as JSON. | [Benchmark report](benchmark/README.md) |
| [`fleet/`](fleet/README.md) | The generated fleet agent metrics page: spans, tool calls, LLM calls, handoffs and error rate per agent, from a recorded trace. | [Fleet metrics](fleet/README.md) |
| [`teaching/`](teaching/README.md) | The teaching set: 200 small runnable examples, one JSONL record each. | [Teaching set](teaching/README.md) |
| [`audit/`](audit/REPOSITORY_AUDIT.md) | The repository audit: the capability matrix, findings by priority, the roadmap. | [Repository audit](audit/REPOSITORY_AUDIT.md) |

## The website

`docs/*.html` is the published site — <https://chaudharyvivek1.github.io/setu-forge/> — built by
`node docs/site/build.mjs` from this folder and from the repository's own data. The pages that
are not a markdown file are built from the repository:

| Page | Built from |
|---|---|
| `index.html` — the landing page | the counts the repository holds today (targets, diagnostic pages, tests, docs pages) and the npm version |
| `learn.html` | [`learn.md`](learn.md) |
| `docs.html` — the documentation hub | the page list of this site |
| `languages.html` and `languages-<target>.html` (17) | the backend feature matrix and `tests/fixtures/<target>/` |
| `packages.html` | [`site/packages.json`](site/packages.json) |
| `updates.html` | `CHANGELOG.md` and the git log |
| `sitemap.xml`, `robots.txt`, `site/search.json` | the page list |

The new guides beside the existing ones: [setup](guides/setup.md),
[the repository layout](guides/structure.md), [errors and warnings](guides/errors.md),
[build an application](guides/build-apps.md), [convert code](guides/convert-code.md) and
[learn Setu](learn.md).

## What is checked, and where

`tools/verify.sh` is the gate; `.github/workflows/ci.yml` runs it on every push and pull request.

| Check | Tool | What it checks |
|---|---|---|
| Plan docs | `tools/check_docs.py` | Every link inside `docs/setu-plan` resolves, every index count is right, every page has an owner. |
| Docs outside the plan | `tools/check_docs_extra.py` (WP-145) | Every relative link in `docs/guides`, `docs/diagnostics`, `docs/backends`, `docs/benchmark` and `docs/fleet` resolves, and every count a page states there matches the folder it counts. |
| Diagnostic wording | `tools/check-diagnostic-style.mjs` | The message tables follow the wording rules in [`diagnostics/style-guide.md`](diagnostics/style-guide.md), and `diagnostics/messages.md` is in sync with them. |
| Diagnostic catalogue | `tools/gen-diagnostic-catalogue.mjs`, `tools/gen-diagnostic-catalogue-e3-e4.mjs` | The generated `E*.md` pages are in sync with the compiler's record tables (`--check`). |
| Backend matrix | `tools/gen-backend-matrix.mjs` | [`backends/feature-matrix.md`](backends/feature-matrix.md) is in sync with the backends (`--check`). |
| Fleet metrics | `tools/gen-fleet-metrics.mjs` | [`fleet/metrics.md`](fleet/metrics.md) is in sync with the recorded trace (`--check`). |
| Benchmark report | `tools/gen-benchmark-report.mjs` | [`benchmark/token-benchmark-v1.md`](benchmark/token-benchmark-v1.md) and its JSON are in sync with the measurements (`--check`). |

A link that is shown as code — `[link](target)` in backticks, as
[`diagnostics/style-guide.md`](diagnostics/style-guide.md) writes it — is not a link, and the
checker skips it.

## Counts today

- `docs/diagnostics` holds **495** pages: 310 generated from the compiler's 40 record tables
  (E10xx, E20xx, E29xx, E30xx, E40xx, E50xx, E60xx, E88xx, E89xx, E9xxx and W10xx) and 185
  pages for plan codes the compiler does not implement yet, each marked not implemented.
  `messages.md` lists **288** codes · **296** records · **40** tables.
- `docs/setu-plan/02-compiler/diagnostics` holds **320** diagnostic pages (the index excluded).
- `docs/teaching` holds **200** examples; `docs/guides` holds 12 pages; `docs/backends` 2;
  `docs/benchmark` 2; `docs/fleet` 2.

`tools/check_docs_extra.py` checks every count a page in those folders states against the
folder it counts, and reports **0 wrong, 0 drift**. Run it with `--strict` to make any future
drift fail the gate.

## The documentation site

`docs/site/build.mjs` renders `README.md` and `docs/**/*.md` into the static site that
`.github/workflows/pages.yml` publishes at <https://chaudharyvivek1.github.io/setu-forge/>.
After editing a markdown file, run:

```bash
node docs/site/build.mjs
```
