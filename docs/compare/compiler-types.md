# The type system

## The types

- primitives: `int`, `float`, `string`, `bool`, `bytes`, `unit`; `never` is the bottom type
- `list[T]`, `map[K, V]`, tuples `(A, B)`
- `struct`, `enum` (tagged unions with payloads), `match` over them
- generics `fn wrap[T](v: T) -> T`, traits and impls
- `Option[T]` (`T?`), `Result[T, E]`; `Some`/`None`/`Ok`/`Err` are prelude constructors
- function types, closures

## How checking works

Type inference and unification live in `src/typecheck/` (check.ts, infer.ts, env.ts, decls.ts);
the diagnostics are the E40xx family. Exhaustiveness of `match` is checked separately
(`src/exhaustiveness/`, E4031). A type that cannot be inferred is E4012.

## What is not checked yet

- no numeric conversions between `int` and `float` (`int(f)` is not a function)
- `Result` and `Option` are typed by the checker, but the methods are a closed list
- generic bounds and higher-kinded uses are limited

## See also

- [How the compiler works](../compiler.html) · [Errors and warnings](../guides-errors.html)

