# Choosing a target

## By what you are building

| You are building | First choice today | Why |
|---|---|---|
| something in the browser | `js` | runtime-verified; the browser runs it directly |
| a script on a server | `js` (node) or `py` | both runtime-verified |
| a typed JavaScript library | `ts` | compile-only; type-checked with tsc |
| a JVM service | `java` or `kotlin` | toolchain-checked / structural-only |
| a native binary | `go`, `rust`, `cpp`, `zig` | toolchain-checked, except zig (structural-only) |
| a .NET service | `cs` | toolchain-checked, 12 of 12 probes emit |
| a database schema | `sql` | 0 of 12 probes emit — the weakest target |
| WebAssembly | `wasm` | 5 of 12 probes emit, the `.wat` text format |

## Read the evidence level, not the label

A target that **emits** is not a target whose output has been **run**. Check `setuc targets` and
the [feature matrix](../backends-feature-matrix.html) before relying on a construct: a cell that
is not `emits` is the code the backend will report.

## See also

- [Capabilities](../capabilities.html) · [The 17 backends](compiler-backends.html)

