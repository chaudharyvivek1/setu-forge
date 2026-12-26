# Backlog A-09 — the README says which modules are a library

**When:** 2026-12-27. **Gate:** 2,254 tests (2,248 pass, 6 skipped), VERIFY PASSED.

## What

The audit found 38 of the 52 `src/` modules are library-only — real, tested code that no `setuc`
command calls (`src/runtime`, `src/contextpack`, `src/replay`, `src/lsp`, `src/summary`, …). The
README's module map listed them beside the compiler pipeline, so a reader could believe the
agent runtime runs tools.

The map now says:

> Modules marked **library** are tested and real, but no `setuc` command calls them yet — they
> are a library you import, not part of the compiler pipeline.

and every library-only row carries **library** (26 rows); the agent-runtime row adds "no CLI
command runs an agent, and nothing executes a tool from a model response".

`tests/docs/readme-library-label.test.ts` keeps the mark honest: the note is present, the agent
runtime row is marked, the rows for `src/runtime/`, `src/contextpack/`, `src/lsp/` and
`src/summary/` are marked, and the CLI row is not.

## Found while starting A-07 — `import` does not type-check (new finding A-11)

```setu
// math.setu: pub fn double(x: int) -> int { return x * 2 }
// main.setu: import "math" as m
//            print(m.double(21))
$ setuc check main.setu
main.setu:3:7: error[E4019]: Field access on a non-struct
```

The parser and `src/frontend/import-resolver.ts` exist, but the type checker never loads the
imported module. A-07 (the multi-module corpus) is therefore **blocked** and split: A-07a makes
`import` work end to end, A-07b adds the corpus.
