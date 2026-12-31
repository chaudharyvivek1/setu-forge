# Concurrency checks

## What is checked

`src/concurrency/check.ts` checks the concurrency rules: lock order and the send rules (E61xx).
`async fn` and `task` blocks exist in the language; `src/async/` is the async lowering library.

## How the targets see it

`async fn` is emitted as a native async function on js, py, ts and cs; java emits a virtual
thread (`SetuRuntime.spawn`), kotlin a `suspend fun`; go, rust, cpp, swift, php, ruby, lua, dart
and zig report a diagnostic (see the [feature matrix](../backends-feature-matrix.html)).

## See also

- [How the compiler works](../compiler.html)

