# Convert code: from another language to Setu, and from Setu to a target

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

Two directions, two different jobs. Setu emits to 17 targets today; the other direction — an
existing program in another language rewritten as Setu — is done by hand, with the compiler
checking each step.

## From Setu to a target

One source, 17 outputs. `setuc build` picks the target:

```bash
setuc build app.setu --target js     --out out/app.mjs
setuc build app.setu --target py     --out out/app.py
setuc build app.setu --target ts     --out out/app.ts
setuc build app.setu --target java   --out out/SetuModule.java
setuc build app.setu --target go     --out out/main.go
setuc build app.setu --target rust   --out out/app.rs
setuc build app.setu --target cs     --out out/Probe.cs
setuc build app.setu --target cpp    --out out/app.cpp
setuc build app.setu --target swift  --out out/app.swift
setuc build app.setu --target kotlin --out out/app.kt
setuc build app.setu --target wasm   --out out/app.wat
setuc build app.setu --target sql    --out out/app.sql
setuc build app.setu --target php    --out out/app.php
setuc build app.setu --target ruby   --out out/app.rb
setuc build app.setu --target lua    --out out/app.lua
setuc build app.setu --target dart   --out out/app.dart
setuc build app.setu --target zig    --out out/app.zig
```

Each target has a page under [the backend matrix](../backends/feature-matrix.md) that says what it emits today and how
it is checked in CI. A construct a target cannot express is a diagnostic from that backend's own
family (`E89xx`, `E9xxx`) — the build stops and names the construct.

## From another language to Setu

There is no automatic translator. The workflow that works:

1. **Write the smallest program that does something.** One function, one call, one `print`.
2. **Run `setuc check` after every step.** The compiler is the reviewer: a type error, an unknown
   name or a missing effect is reported with a code and a fix before anything runs.
3. **Run it** with `setuc run file.setu` and compare what it prints with the original program.
4. **Add the next piece** — a struct, an enum, a `match`, a module.

The mapping a reader needs most often:

| In another language | In Setu |
|---|---|
| `let` / `const` | `let` (immutable; `let mut` is mutable) |
| a function | `fn name(a: int) -> int { ... }` |
| `switch` | `match` (the compiler checks that every case is covered) |
| `null` / `nil` | `Option[T]`: `Some(x)` or `None` |
| exceptions | `Result[T, E]`: `Ok(x)` or `Err(e)`; `try` / `throw` also exist |
| an interface | `trait` and `impl` (checked by `setuc check`) |
| a module | one `.setu` file with `pub` items, imported with `import "path" as name` |
| integer division | `9 / 2` is 4 (`int / int`); `9.0 / 2.0` is 4.5 |
| a loop | `while`, `for x in list`, `break`, `continue` |

## Checking a conversion

- `setuc check` must print `ok (0 diagnostics)` on the entry file — it checks every module the
  program imports.
- `setuc run` prints what the original prints: compare the two outputs.
- the same program can be built for a second target and run there; a difference between two
  targets on the same source is a compiler bug, and the differential fuzzer
  (`tests/fuzz/`) exists to find them.

## Next

- [Learn Setu](../learn.md)
- [Build an application](build-apps.md)
- [Errors and warnings](errors.md)
- [the backend matrix](../backends/feature-matrix.md)
