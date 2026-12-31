# zig

## What it is

A compiled systems language (2016) focused on explicitness: no hidden allocations, comptime, and C interop.

## How it runs

Compiled to native code; manual memory with an allocator passed explicitly; `comptime` replaces macros and generics.

## Security model

- no hidden control flow or allocations; bounds checks in safe builds
- manual memory means the classic memory bugs are possible
- the package manager is built into the build system

## Ecosystem

- build system and package manager built in
- C libraries via `@cImport`
- a small but growing ecosystem

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| simple, explicit language with comptime | a young ecosystem |
| excellent C interop and cross-compilation | the language is still changing |
| small, fast binaries | few libraries |

## Setu beside it

**Target `zig` — evidence: structural-only.** Emitter: `src/backend/zig/emit.ts`.
- Feature matrix: **11 of 12 probe features emit** — `async` reports E8802.
- No Zig toolchain runs in CI: the emitted text is checked structurally.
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
setuc build hello.setu --target zig
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
