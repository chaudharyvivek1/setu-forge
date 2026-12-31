# The 17 backends

## The backends

One emitter per target in `src/backend/<id>/emit.ts` (plus a runtime shim where the target needs
one), each with its own diagnostic family (E88xx–E99xx):

js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql, php, ruby, lua, dart, zig.

## The evidence levels

Every target carries one of four levels (`src/build/capabilities.ts`, printed by `setuc targets`):

- **runtime-verified** — js, py: the conformance corpus is compiled and run in CI
- **compile-only** — ts: compiled and judged, never executed
- **toolchain-checked** — java, go, rust, cs, cpp, swift, lua, wasm, sql, php, ruby: one probe
  fixture compiled and run by `tools/check-backends.sh` when the toolchain is on PATH
- **structural-only** — kotlin, dart, zig: the emitted text is inspected, no toolchain runs it

## The feature matrix

12 probes × 17 targets, generated from the compiler by `tools/gen-backend-matrix.mjs`:
[the matrix](../backends-feature-matrix.html). A cell is `emits` or the diagnostic code the
backend reports for that construct.

## See also

- [Capabilities](../capabilities.html) · [Choosing a target](compiler-choosing-a-target.html)

