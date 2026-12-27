# The site, part two — five pages per target, the language, the compiler, the goals, a playground

**When:** 2026-12-27. **Gate:** `bash tools/verify.sh`.

The target pages were one page each with everything on it. They are now five pages each, and the
site has three new top-level pages about the language, the compiler and the goals, plus a browser
playground.

## The target pages (× 17)

| Page | What it says |
|---|---|
| `languages-<t>.html` | the overview: emitted file, build command, the CI proof level, how many features it emits, and links to the four detail pages |
| `languages-<t>-compiler.html` | **how setuc compiles to that target**: the path from a .setu file to the target's source (front end → HIR → emitter → runtime shim → file), the emitter's own design notes — the docblock of `src/backend/<t>/emit.ts`, 92–265 lines of real documentation — the files of the backend with line counts, and the diagnostic codes it reports |
| `languages-<t>-features.html` | the feature-matrix column for the target: what it emits, what it reports a diagnostic for, what is not there yet |
| `languages-<t>-usage.html` | install → write the program → `setuc check` → `setuc build --target` → the toolchain command → expected output, and the emitted sample (header + the module's last lines, from `docs/site/samples.json`) |
| `languages-<t>-tests.html` | the level of proof and what it means, the fixtures, the three probe programs CI compiles and runs, where the tests live, and the commands to run them |

`docs/site/samples.json` is written by the new `tools/gen-site-samples.mjs`: it runs the built
compiler over one small program per target and records the emitted file's line count, header and
tail (sql uses its own fixture — it emits a schema, not a program).

## The site-wide pages

- **Language** (`language.html`) — what the language gives you (a feature table), how it works, what
  it does not have yet, and how to use it.
- **Compiler** (`compiler.html`) — the pipeline as an SVG diagram (source → lexer → parser → AST →
  type check → effect check → HIR → emitter → target source), the stages with the paths they live
  in, emission errors vs analysis diagnostics, the commands and their exit codes, the backends
  with a bar chart of the feature-matrix rows each one emits, and how the compiler is checked.
  It states that SIR is not on the build path: `setuc build` goes HIR → emitter, `setuc sir` is a
  separate command and no backend reads SIR today.
- **Goals** (`goals.html`) — the problem, what the language delivers, what it has reached (150/150
  work packages, 2,357 tests, 17 targets, 11 compiled and run in CI, 495 diagnostic pages, setuc
  0.0.3), the plan's success metrics, the future scope and the known gaps.

## The playground

`playground.html` — a textarea, Run and Check. The compiler runs in the browser: `docs/site/playground.js`
is an esbuild bundle (230 KB) of `docs/site/playground-entry.ts`, which imports the front end
(`src/build/pipeline.ts`) and the JavaScript backend (`src/backend/js/emit.ts`) — neither has a Node
built-in import. Run emits the JavaScript and evaluates it with a capturing `console`; Check prints
the compiler's own diagnostics (code, cause, fix, line, column). `tools/build-playground.mjs`
rebuilds the bundle (esbuild is not a package dependency; the bundle is committed).
The other 16 targets cannot run in a browser and the page says so.

## A CSS bug found on the way

The first `@media (max-width:860px)` block in the site CSS had no closing brace, so every rule
after it — the second media query and everything added since — was nested inside it and only
applied on narrow screens. Closed; the new diagram and playground styles now apply at every width.

## Checks

- `node tools/check_site.mjs` — 620 pages, 338,948 internal links, the head of every page, the
  search index, the sitemap, the package versions, and the new pages: the four detail pages of
  every target, Language, Compiler, Goals, Playground, `playground.js` and `playground-ui.js`.
- headless Chromium: the playground's Run prints `green` and `10` for the default program; Check
  on a bad program prints `2:10: error[E4003]: Type mismatch in return` with cause and fix; no
  page errors.
- screenshots of `compiler.html` (diagram, bars) and `playground.html` reviewed.

## Not done

- the playground runs only the JavaScript target; building for the other 16 needs the CLI;
- the emitter notes are rendered as they are written in the source docblock — a backend whose
  docblock is thin gets a thin page.
