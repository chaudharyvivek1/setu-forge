# Backends — generated documentation

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

This folder holds documentation that is **generated from the compiler**, not written by hand.

| Page | Generator | What it shows |
|---|---|---|
| [feature-matrix.md](feature-matrix.md) | `tools/gen-backend-matrix.mjs` (WP-142) | The seventeen backends (js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig) against twelve language features: what each backend emits today and what it reports as a diagnostic. |

## Regenerating

The page reads the build (`dist/`), so build first:

```sh
npm run build
node tools/gen-backend-matrix.mjs            # write docs/backends/feature-matrix.md
node tools/gen-backend-matrix.mjs --check    # exit 1 when the page is out of date
```

`tests/docs/backend-matrix.test.ts` runs the `--check` form, so a stale page fails `npm test`.

## How the feature matrix is derived

Each feature has a small Setu probe module inside the generator. The probe goes through the shared
front end (`runFrontEnd` in `src/build/pipeline.ts`) and then through each backend's own emitter
(`emitJsModule`, `emitPyModule`, `emitTsModule`, `emitJavaModule`, `emitGoModule`, `emitRustModule`,
`emitCsModule`, `emitCppModule`, `emitSwiftModule`, `emitKotlinModule`, `emitWasmModule`,
`emitSqlModule`, `emitPhpModule`, `emitRubyModule`, `emitLuaModule`, `emitDartModule`,
`emitZigModule`) with that backend's default options. The cell is what came back:

- a diagnostic code the backend reported for the construct, taken from the code the emitter
  returns (and titled from the backend's `<ID>_BACKEND_DIAGNOSTIC_RECORDS` table), or
- `emits` — the emitter reported nothing and the construct is present in the emitted module body,
  or
- `not known from code` — the probe could not settle it (the front end blocked the probe, the
  emitter threw, or nothing was reported while the construct is absent from the emitted text).

No cell is filled in by hand, and nothing is inferred from the plan pages. The plan's
[backends index](../setu-plan/04-backends/INDEX.md) names eighteen targets; this matrix covers the
seventeen the compiler has an emitter for today. Every one of them is a selectable build target
(`BUILD_TARGETS` in `src/build/targets.ts` — all seventeen since audit backlog A-05); the matrix
says so in its "Backends a build can select today" section.

## Related

- [Diagnostic catalogue](../diagnostics/messages.md) — the codes the matrix cells name.
- [Backends index (plan)](../setu-plan/04-backends/INDEX.md) — the eighteen targets.
