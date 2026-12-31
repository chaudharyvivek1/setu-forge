# cpp

## What it is

C++ — a compiled, multi-paradigm systems language (Bjarne Stroustrup, 1985): classes, templates, RAII, and manual memory management on top of C.

## How it runs

Compiled to native code. No GC: ownership is by convention (RAII, smart pointers). Templates are compile-time generic code; undefined behaviour is the classic foot-gun.

## Security model

- memory errors are possible: buffer overflow, use-after-free, integer overflow
- undefined behaviour lets the optimiser do anything
- the dependency story is build-system based (CMake, vcpkg, Conan)

## Ecosystem

- STL, Boost, Qt
- game engines, HPC, embedded
- CMake, vcpkg, Conan

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| zero-overhead abstraction and direct control | memory safety is the programmer's job |
| the largest body of native libraries | slow builds and a heavy template model |
| runs everywhere there is a C compiler | a very large, complex language |

## Setu beside it

**Target `cpp` — evidence: toolchain-checked.** Emitter: `src/backend/cpp/emit.ts`.
- Feature matrix: **11 of 12 probe features emit** — `async` reports E9302.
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
setuc build hello.setu --target cpp
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
