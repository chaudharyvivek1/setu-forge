# rust

## What it is

A statically typed, compiled systems language (Mozilla, 2010) with ownership and borrowing checked at compile time, and no garbage collector.

## How it runs

Compiled to native code through LLVM. Memory is freed deterministically (RAII); `Result`/`Option` and `?` carry errors; threads are checked for data races by the borrow checker.

## Security model

- Memory safety without a GC: no dangling pointers, no data races in safe code
- `unsafe` blocks switch the guarantees off
- crates.io is a large supply chain to vet

## Ecosystem

- Cargo and crates.io
- web: actix-web, axum, rocket
- databases: sqlx, diesel
- WASM targets and embedded

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| memory and thread safety checked at compile time | a steep learning curve (ownership, lifetimes) |
| C-level performance with high-level ergonomics | long compile times |
| the `Result`/`Option` model and `match` | smaller pool of developers than Java or JavaScript |

## Setu beside it

**Target `rust` — evidence: toolchain-checked.** Emitter: `src/backend/rust/emit.ts`.
- Feature matrix: **10 of 12 probe features emit** — structs report E9104; `async` E9102.
- Generics are emitted with the type parameter erased (except on ts); an `effect` clause is dropped.

## A probe

```setu
module hello

fn total(xs: list[int]) -> int {
  let mut acc = 0
  for x in xs {
    acc += x
  }
  return acc
}

print(total([1, 2, 3, 4]))
```

```sh
setuc check hello.setu
setuc build hello.setu --target rust
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
