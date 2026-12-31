# Mixing Setu into an existing project

## The realistic path today

1. Write the module in Setu.
2. `setuc check module.setu` — get the diagnostics.
3. `setuc build module.setu --target js --out module.mjs` — emit the JavaScript module.
4. Import `module.mjs` from the existing JavaScript project.

The Setu module is a plain module in the target language: no runtime of its own, no dependency.

## What to expect

- the emitted file is self-contained (it carries the runtime shim)
- what Setu checks (types, effects, exhaustiveness, ownership) is checked before emission; the
  target does not re-check it
- the emitted code does not call back into JavaScript libraries — there is no FFI
- the target's evidence level (runtime-verified / compile-only / toolchain-checked /
  structural-only) is what you can rely on
