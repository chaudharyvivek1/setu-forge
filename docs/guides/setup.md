# Set up the compiler

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

Two ways to get `setuc`: the npm package, or a build from the repository.

## From npm

```bash
npm install -g setuc
setuc --version        # the version the registry has today
```

The package needs Node 20 or newer and has no runtime dependency. `setuc` is the `bin` entry
(`dist/src/cli.js`); the package ships the compiled compiler and `grammar/setu.ebnf`.

## From a clone

```bash
git clone https://github.com/chaudharyvivek1/setu-forge.git
cd setu-forge
npm install
npm run build
node dist/src/cli.js --version
```

`npm run build` compiles `src/` into `dist/src/` with TypeScript. There is no bundler: the
compiler is plain ESM.

## Run the checks

```bash
npm test                # the whole test suite
bash tools/verify.sh    # the gate: docs checks, typecheck, build, tests, determinism
```

The gate is what CI runs on every pull request. It checks the documentation links and counts,
type-checks and builds the compiler, runs the suite, regenerates the diagnostic catalogue and
the docs site and fails when anything drifted, and builds twice to prove the output is
byte-identical.

## Your first program

```bash
printf 'print(1 + 2)\n' > hello.setu
node dist/src/cli.js check hello.setu     # ok (0 diagnostics)
node dist/src/cli.js run hello.setu       # 3
node dist/src/cli.js build hello.setu --target py   # Python source on stdout
```

## Where things are

| Path | What it is |
|---|---|
| `src/cli.ts` | the CLI: `check`, `build`, `run`, `explain`, `duplicates`, `fmt`, `sir`, `ledger` |
| `src/frontend/` | lexer, parser, CST, AST, name resolution, the import resolver, the formatter |
| `src/typecheck/`, `src/types/` | the type checker and the type model |
| `src/hir/`, `src/sir/` | the two IRs; `src/sir/` holds the verifier and the passes |
| `src/backend/<target>/` | one directory per target: emitter, diagnostics, runtime shim |
| `tests/` | the suite: conformance corpus, per-backend tests, docs tests, the fuzzers |
| `tools/` | the gate (`verify.sh`) and the generators (catalogue, backend matrix, docs site) |
| `docs/` | this site, the guides, the catalogue and the specification set (`docs/setu-plan/`) |

The full map is in [the repository layout](structure.md).

## Next

- [Learn Setu](../learn.md) — the language in one page.
- [Build an application](build-apps.md) — a program, a library, a framework.
- [Errors and warnings](errors.md) — how to read what the compiler prints.
