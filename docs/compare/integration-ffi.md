# FFI — calling another language

## Status: not implemented

There is no FFI in Setu today: no `extern` declaration, no `unsafe` block, no pointer type, no
way to call a C function or a JavaScript library from a Setu program.

## What the language does have

- **17 emitters**: the way out of Setu is to emit the target's source. A Setu module that is
  emitted to JavaScript is a JavaScript module.
- `effect[io]`-style clauses: the plan's capability model, checked by `src/effects/`.

## What it would take

- a declaration of external functions with types
- an `unsafe` marker so the checker knows where the guarantees stop
- a per-target mapping of the ABI (C for the native targets, the JavaScript module system, …)
- tests per target that the boundary holds
