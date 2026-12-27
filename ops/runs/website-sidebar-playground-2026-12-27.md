# The sidebar per page, and the playground's limits

**When:** 2026-12-27. **Gate:** `bash tools/verify.sh`.

The sidebar listed only the markdown pages of the repository, so a generated page — Language,
Compiler, Goals, Playground, and the 85 target pages — had nothing in the sidebar and nothing
highlighted. The playground said it could not run the other targets in one sentence; it now has a
section that says why.

## The sidebar

`docs/site/build.mjs` builds the sidebar per page instead of once:

- **Site** — Home, Learn, Language, Compiler, Languages, Goals, Playground, Packages, Updates;
  the current page is marked (`class="on"`), and a target page marks Languages.
- **The current target** (on a `languages-<t>*` page) — Overview, How it compiles, What it emits,
  Usage, Tests, with the current one marked.
- **Targets** — a `<details>` with the 17 targets, open when the page is a target page.
- then the markdown groups as before (guides, the 499 diagnostic families, benchmark, audit …).

`targets` and `TARGET_NAME` moved above the sidebar code so the page loop can use them.

## The playground

- An **Example** menu: Hello Setu, Enum and match, Structs, A recursive function, Loops and a
  list, and a missing match arm (shows E4031). Every example was run in headless Chromium:
  `Hello, Setu`, `green`, `3`, `120`, `0 1 2 10`, and the E4031 diagnostic.
- An **Output** heading with the status beside it; Ctrl+Enter runs; Reset restores the default.
- **Why some things do not run here**: only the JavaScript target runs (no `lua5.4`, `javac`,
  `go` or `rustc` in a browser); one file at a time (`import` is not resolved — using a name from
  an imported module reports E3001); no files, network or npm; the same front end, not the whole
  CLI; nothing is saved.

## Found on the way

The Option/Result snippet in `docs/learn.md` does not check clean in this build: `Some` and
`None` are unresolved names (E3001) — the type checker does not model them yet (the CLI's own
note says so). The playground's first Option example was replaced with a struct and a recursion
example that do run. `docs/learn.md` still carries the snippet and is not changed here.

## Checks

- `node tools/check_site.mjs` — 620 pages, 353,018 internal links ok.
- headless Chromium: the six examples run; on `languages-lua-compiler.html` the sidebar shows the
  Site block with Languages marked, the Lua 5.4 block with How it compiles marked, and the
  Targets details open with 17 entries; no page errors.
- screenshots of `playground.html` and a target page reviewed.
