# Repository map — what exists, what is wired, what is a library

**Commit:** `479e515`. **Evidence:** read of `src/**`, `src/cli.ts`, `package.json`, and a
transitive import walk over `src/**/*.ts` from `src/cli.ts` (script at the end).

## Entry points

| Entry point | Path | What it does |
|---|---|---|
| CLI binary | `dist/src/cli.js` (`bin: setuc`) | `run(argv, io)` — subcommands `check`, `build`, `run`, `explain`, `fmt`, `sir`, `ledger` |
| module entry | `src/main.ts` | the wrapper the binary boots through |
| library | `src/cli.ts` exports `analyzeSource`, `emitSource`, `describeModule`, `renderFormatDiff`, `run` | what the tests and tools call |
| fuzz CLI | `src/fuzz/cli.ts` | `node dist/src/fuzz/cli.js --seed N --count N` — differential js vs py |
| bootstrap | `bootstrap/lexer.setu` | a lexer written in Setu (first self-hosted stage) |

`setuc --version` prints **0.0.1** while `package.json` says **0.0.2** — the constant
`SETUC_VERSION` in `src/cli.ts:139` was not bumped by the `release: v0.0.2` commit. (Finding A-1.)

## The pipeline the CLI actually runs

`src/cli.ts` → `analyzeSource(source)` (line 333) does the front end **inline**:

```
lex(source) → parse(tokens) → lowerCstToAst(tree)
  → resolveNames(ast)
  → checkDeclarations(ast, resolution) + checkExpressions(ast, resolution)
  → checkEffects(ast, { resolution })
```

`emitSource(source, target)` then calls `emitJsModule` / `emitPyModule` / `emitTsModule`
(`src/backend/{js,py,ts}/emit.ts`). `setuc sir` calls `src/sir/lower.ts` + `src/sir/verify.ts`
(+ `src/passes/*` with `--passes`); `setuc run` spawns `node` on the emitted JavaScript;
`setuc ledger` uses `process/ledger/`.

**A second front-end driver exists**: `src/build/pipeline.ts:runFrontEnd` repeats the same six
steps, and `src/build/driver.ts` wraps it. Nothing in the CLI imports it — only
`process/benchmark/perf.ts` and the tests do. Two copies of the pipeline must stay in sync. (A-2.)

`src/build/targets.ts:40` — `BUILD_TARGETS = ["js", "py", "ts"]`. The other 14 emitters exist and
are tested directly (`tests/backend/*`), but `setuc build --target <name>` refuses them.

## Module reachability (transitive import walk from `src/cli.ts`)

**Reachable from the CLI — 14 of 52 modules:** `agents` (via `backend/js/emit.ts` importing
`agents/check.js`), `backend`, `conformance` (via `diagnostics/replay.ts`), `diagnostics`,
`effects`, `exhaustiveness` (via `passes/match-lower.ts`), `frontend`, `hir`, `ledger`, `passes`,
`sir`, `typecheck`, `types`, and `cli` itself.

**Library-only — 38 modules:** `assumptions`, `async`, `atomic`, `benchmark`, `budget`, `build`,
`checkpoint`, `closures`, `concurrency`, `constraints`, `contextpack`, `contracts`, `costmodel`,
`dashboard`, `duplicates`, `fleet`, `fuzz`, `gates`, `handlers`, `handoff`, `incremental`,
`lsp`, `migrate`, `modelcheck`, `mono`, `mutation`, `option-result`, `ownership`, `postmortem`,
`proofs`, `release`, `replay`, `runtime`, `selfcheck`, `sourcemap`, `summary`, `tasks`, `traits`.

Each of these is real code with its own test file — but `setuc check` never calls it. Reproduced:

```
$ printf 'enum C { Red, Blue }\nfn f(c: C) -> int {\n  return match c { C.Red => 1 }\n}\nprint(f(C.Blue))\n' > /tmp/ex.setu
$ node dist/src/cli.js check /tmp/ex.setu
setuc check: /tmp/ex.setu: ok (0 diagnostics)
```

The exhaustiveness checker (`src/exhaustiveness/check.ts`, **E4031**) is reachable only through
`passes/match-lower.ts`, i.e. through `setuc sir --passes match-lower`, never through
`setuc check`. The same holds for `src/ownership/check.ts`, `src/concurrency/check.ts`,
`src/traits/resolve.ts`, `src/contracts/*`, `src/duplicates/*`, `src/mono/*`, `src/closures/*`.

## Tests

`npm test` → `node --test dist/tests/` — 184 test files, **2,244 tests, 2,238 pass, 6 skipped**
(the 6 are Java compile-and-run cases: `no JDK on PATH`). See `test-inventory.md`.

## CI

| Workflow | What it runs |
|---|---|
| `.github/workflows/ci.yml` | `bash tools/verify.sh` on push and PR — typecheck, build, tests, doc gates, determinism rebuild |
| `.github/workflows/backends.yml` | `bash tools/check-backends.sh` — compiles and runs the emitted probe for 11 backends (java, go, rust, cs, php, ruby, cpp, swift, lua, wasm, sql) and compares stdout with the JavaScript run |
| `.github/workflows/pages.yml` | publishes `docs/` as the documentation site |
| `.github/workflows/release.yml` | the release workflow |

## Packaging

`package.json`: `name: setuc`, `version: 0.0.2`, `type: module`, `bin: {setuc: dist/src/cli.js}`,
`engines.node >= 20`, `files: [dist/src, grammar, agents, ops, README.md, LICENSE, CHANGELOG.md]`,
`prepublishOnly: npm run build`. `npm pack --dry-run` → **747 files, 2.2 MB tarball, 10.2 MB
unpacked** — `ops/` (the work-package ledger) and `agents/` (the fleet registry) ship with the
compiler. (A-4.)

## Security-sensitive boundaries

- the CLI reads the file named on the command line and spawns `node` for `setuc run`.
- `tools/check-backends.sh` (CI only) spawns `javac`, `go`, `rustc`, `dotnet`, `php`, `ruby`,
  `g++`, `swiftc`, `lua`, `wat2wasm`, `sqlite3` on emitted code.
- the agent runtime (`src/runtime/`, `process/contextpack/`, `process/replay/`) is a library; no tool is
  executed from a model response anywhere in the CLI, and `src/` makes no network call.

## Reproduce the reachability walk

```bash
python3 - <<'PY'
import pathlib, re, collections
root = pathlib.Path('src').resolve(); files = list(root.rglob('*.ts'))
def top(p):
    parts = p.relative_to(root).parts
    return parts[0] if len(parts) > 1 else 'cli'
edges = collections.defaultdict(set)
for f in files:
    for m in re.finditer(r'from\s+"(\.[^"]+)"', f.read_text()):
        t = (f.parent / m.group(1)).resolve()
        try: rel = t.relative_to(root)
        except ValueError: continue
        edges[top(f)].add(rel.parts[0] if len(rel.parts) > 1 else 'cli')
seen, q = set(), collections.deque(['cli'])
while q:
    cur = q.popleft()
    for nxt in edges.get(cur, ()):
        if nxt not in seen: seen.add(nxt); q.append(nxt)
allmods = {top(f) for f in files}
print(len(seen), 'reachable;', sorted(allmods - seen - {'cli'}))
PY
```
