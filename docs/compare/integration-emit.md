# Emitting to a target

## What it does

`setuc build file.setu --target <id> [--out <path>]` runs the front end, lowers to SIR, runs the
passes and writes the target's source. With no `--out` the source goes to stdout with a one-line
summary.

```sh
setuc build hello.setu --target js --out hello.mjs
setuc build hello.setu --target py --out hello.py
```

The targets `--target` accepts: js, py, ts, java, go, rust, cs, cpp, swift, kotlin, wasm, sql,
php, ruby, lua, dart, zig.

## What the emitted file is

A self-contained module: the target's source plus the runtime shim the backend needs
(`src/backend/<id>/runtime.ts`). Multi-file programs emit one file per module on the JavaScript
target (`import "math" as m`).

## What is lost in emission

The feature matrix is the list: a generic type parameter is erased on every target except ts;
an `effect` clause is dropped; `async` is native on js/py/ts/cs and a diagnostic on several
others. Run `setuc targets` for the evidence level of the target you pick.
