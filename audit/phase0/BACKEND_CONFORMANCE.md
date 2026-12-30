# Backend conformance — Phase 0 baseline

**Date:** 2026-12-30 · **Commit:** `802534f` (main)

Two independent sources, both generated from the code:

1. `docs/backends/feature-matrix.md` — `tools/gen-backend-matrix.mjs` runs 12 probe modules
   through the front end and each backend's emitter and records `emits` or the diagnostic code.
2. `src/conformance/multi-target.ts` — the runner that compiles and **executes** corpus cases.
   It registers three targets only: `js` (run under node), `py` (run under `python3` when it
   exists), `ts` (compile-only — Node 20 cannot execute TypeScript). Every other target is
   skipped with "no backend for target '<id>' in this runner".

A target is **runtime-verified** only when source 2 executes it. Emission is not conformance.

## Per-target table

| Target | Emitter lines | Probe features emitted (of 12) | Runtime conformance | Level |
|---|---:|---:|---|---|
| js | 1,778 | 12 | run (node) | implemented |
| cs | 1,737 | 12 | none | emits-only |
| kotlin | 1,697 | 12 | none | emits-only |
| py | 1,450 | 11 | run (python3, if installed) | partial |
| cpp | 2,031 | 11 | none | emits-only |
| php | 1,584 | 11 | none | emits-only |
| ruby | 1,670 | 11 | none | emits-only |
| dart | 1,447 | 11 | none | emits-only |
| zig | 2,253 | 11 | none | emits-only |
| ts | 1,143 | 11 | compile-only | partial |
| rust | 1,740 | 10 | none | emits-only |
| swift | 1,433 | 10 | none | emits-only |
| java | 1,826 | 9 | none | emits-only |
| lua | 1,203 | 9 | none | emits-only |
| go | 1,865 | 8 | none | emits-only |
| wasm | 1,809 | 5 | none | emits-only |
| sql | 700 | 0 | none | structural-only |

Feature coverage is the count of `emits` cells over the 12 probes: literals, functions, closures,
if/else, loops, structs, enums, match, Option/Result, generics, effects, async. SQL emits 0 of
12 — it reports E9602/E9604 for every probe.

## What the matrix shows beyond the counts

- Effects: every backend that emits an effect clause **drops** it ("emits, clause dropped").
- Generics: every backend **erases** the type parameter except ts ("kept").
- async: emitted as a native async function on js/py/ts/cs; java as a virtual thread
  (`SetuRuntime.spawn`), kotlin as `suspend fun`, wasm "async form dropped"; go, rust, cpp,
  swift, php, ruby, lua, dart, zig report a diagnostic.
- Java has an option mode (`types: "native"`) that turns Structs from E8981 into `emits`.

## What is missing

- No runtime evidence for 14 of 17 targets. The repository's own audit (2026-12-25) recorded the
  same: "5 emitters, 1 green on the corpus".
- No machine-readable capability metadata: the support level is prose in this file, not a field
  in the compiler. `setuc targets` and `setuc capabilities` do not exist.
- No recorded toolchain versions per target, no per-target "known limitations" list.
- The matrix covers 12 features; the language has more (contracts, traits, modules, ownership,
  concurrency, patterns with bindings, collections, numeric boundaries, Unicode strings).

## Proposed next step

Make this table a generated artefact: extend `src/conformance/multi-target.ts` to register every
target that has a local toolchain, record per-target `run/pass/fail/skip` with the skip reason,
and emit the table from that run. Then add a `TargetCapability` record (id, name, level,
toolchain, known limits) to the compiler and print it from `setuc targets --format json`.
