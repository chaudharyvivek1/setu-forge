# Website UI + documentation phases

**Source plans:** `setu-forge-website-ui-plan.zip` (00_UI_PLAN, 02_PAGE_TEMPLATES,
03_BUILD_STEPS, 01_design-tokens.css) and `setu-forge-deep-documentation-prompts.zip`
(01_VERIFIED_REPO_FACTS … 07_ACCEPTANCE_CHECKLIST).
**Generator:** `docs/site/build.mjs` (844 lines) → `docs/*.html` (620 pages, committed),
`docs/site/site.css`, `docs/site/site.js`, `docs/site/site-pages.mjs`, `docs/site/search.json`.
**Gate:** `node docs/site/build.mjs` → `node tools/check_site.mjs` →
`python3 tools/check_docs_extra.py` → `bash tools/verify.sh`.

Rules carried from both packs: no framework, no bundler, no new dependency; no invented
facts — a claim must come from the code, the tests, the CLI or a generator; generated pages
change by changing the generator; `docs/setu-plan/**` is the specification and is read-only;
after editing markdown run `node docs/site/build.mjs` and commit the regenerated HTML.

## Phases

| Phase | Work | Files | Check | Status |
|---|---|---|---|---|
| **0** | Process code moved out of `src/` (`process/`); Phase 0 baseline reports | `process/**`, `audit/phase0/**` | `bash tools/verify.sh` | PR #90, #89 |
| **1** | UI foundation: design tokens, 16px/1.7 type scale, 3-column grid (sidebar 260 / content ≤78ch / TOC 200), hero gradient removed, sidebar inner scroll removed | `docs/site/site.css`, `build.mjs` CSS block | build + 360/768/1280 screenshots | done (PR #91) |
| **2** | Navigation: 9 sidebar groups (Start, Language, Compiler, Backends, Tools, AI and agents, Diagnostics, Examples, Project), group collapse + count badge, breadcrumbs from the group path, prev/next pager | `build.mjs` (nav array) | every nav link resolves (`check_site.mjs`) | done (PR #91) |
| **3** | Table of contents: h2/h3 list as the third grid column, sticky; `<details>` disclosure under 1280 px; no TOC under 3 h2s | `build.mjs` | TOC lists every h2 on 5 long pages | done (PR #91) |
| **4** | Code blocks: header strip (language label + Copy), copy via `navigator.clipboard` with fallback, `output` fence styled apart, long blocks scroll at 60vh | `build.mjs`, `site.js`, `site.css` | copy works, keyboard reachable | done (PR #91) |
| **5** | Search palette: `search.json` gains `k` (keywords: headings, error codes, CLI commands, target names) and `kind` (`page`/`code`/`command`/`target`); overlay palette on `/` and Ctrl/Cmd+K, grouped results, `<mark>` highlight | `build.mjs`, `site.js`, `search.json` | `E4026`, `setuc sir`, `wasm`, `agent` each return a hit | done (PR #91) |
| **6** | Page chrome: status badge (Stable / Experimental / Planned / Generated), callouts for Note / Experimental / Not implemented, 404 page, meta description, canonical, Open Graph, JSON-LD, sitemap + robots regenerated | `build.mjs`, `site-pages.mjs` | `check_site.mjs` passes | done (PR #91) |
| **7** | Documentation content pass: wire the 11 existing guides into the sidebar (learn, setup, overview, build-apps, pitfalls, errors, migration, recovery-runbook, stdlib-effects, structure, convert-code); CLI reference from `USAGE` (8 commands, no `test`/`init`); diagnostics family index; backends compatibility page from the feature matrix; AI and agents pages marked library-only; examples; updates/changelog | `docs/guides/*.md`, `docs/site/site-pages.mjs`, generator sources | `check_docs_extra.py`, `check-diagnostic-style.mjs`, `gen-backend-matrix.mjs --check` | CLI reference page done (PR #91); AI/agents pages pending |
| **8** | QA and acceptance: run the 10 acceptance criteria of 00_UI_PLAN §10 and the 07_ACCEPTANCE_CHECKLIST items; rebuild the site; commit the regenerated HTML with the markdown; full `bash tools/verify.sh` | all of the above | `VERIFY PASSED` | pending |

## Evidence for the numbers the docs must keep true

| Number | Value today | Source |
|---|---|---|
| Tests | 2,357 (2,351 pass, 6 skipped) | `node --test dist/tests/` |
| Work packages | 150 / 150 merged | `ops/ledger.json` |
| Targets with an emitter | 17 | `src/cli.ts` TARGETS |
| Targets with a runtime conformance run | js (py if python3), ts compile-only | `src/conformance/multi-target.ts` |
| Diagnostic catalogue pages | 495 (310 generated + 185 plan-only) | `docs/diagnostics/` |
| `src/` reachable from `setuc` | 18 of 52 areas | import walk from `src/cli.ts` |
| Site pages | 620 HTML | `docs/*.html` |
