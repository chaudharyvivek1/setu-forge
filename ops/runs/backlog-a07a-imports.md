# Backlog A-07a — `import "path" as name` works end to end on the JavaScript target

**When:** 2026-12-27. **Gate:** 2,267 tests (2,261 pass, 6 skipped), VERIFY PASSED.
**Why:** audit finding A-11 — the parser and the import resolver existed, but the type checker
never loaded the imported module, so `print(m.double(21))` was E4019 "Field access on a non-struct".

## What now works

```setu
// math.setu
module math
pub fn double(x: int) -> int { return x * 2 }

// main.setu
import "math" as m
print(m.double(21))
```

```
$ setuc check main.setu        →  ok (0 diagnostics)
$ setuc run main.setu          →  42
$ setuc build main.setu --target js --out out/main.mjs
                               →  out/main.mjs + out/math.mjs (import { double } from "./math.mjs")
```

A nested path (`import "lib/triple" as t`) works too.

## Per stage

- **resolve** — `src/frontend/module-graph.ts`: `importSites(tree)` and `resolveImportFile(spec,
  fromFile)` resolve `import "math"` against the importing file's directory (`math.setu`,
  `lib/triple.setu`); `extractImports` uses the same parser.
- **pipeline** — `src/build/pipeline.ts`: `runFrontEnd(source, { imports })` takes each imported
  module's item table (PASS-005 `moduleItems`) and declarations; `runFrontEndProgram(source, {
  file, readFile })` follows the imports breadth-first, each file parsed once, with a module
  bound of 128. The import resolver's own codes are reported: **E3005** unknown module, **E3006**
  unknown import item, **E3004** private item imported.
- **type check** — `src/typecheck/check.ts`: `checkExpressions(ast, resolution, { imports })`;
  `memberType` returns the imported `fn` signature when the object of `.` is an import alias.
- **emit** — no HIR change: the existing member-call machinery (`emitJsProgram`) rewrites the
  call to an ES import; the JS target emits one file per module.
- **CLI** — `analyzeProgram` / `emitJsProgramOf`; `check` analyses the whole program; `run` and
  `build --target js` use the one-file-per-module layout when the program has more than one
  module. Single-module programs take the previous path unchanged.

## Tests

`tests/frontend/import-end-to-end.test.ts` (12 tests, acceptance test "imports: a two-module
program checks and runs"), fixtures under `tests/fixtures/import-e2e/`. No existing test needed
editing; the check output over the 224 error-corpus fixtures is byte-identical to before.

## Gaps

- the other 16 targets emit the entry module only — stated, not half-done;
- a module import cycle is not reported as E3007 yet;
- only `fn` items are reachable through an alias (the grammar marks only `fn` as `pub`);
- `build` without `--out` on a multi-module program is a usage error (there is no other place
  for the entry file);
- the library driver (`src/build/driver.ts`) is not wired to imports — the CLI uses the new path.
