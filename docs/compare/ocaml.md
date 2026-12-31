# ocaml

## What it is

A statically typed, functional language of the ML family (1996) with an emphasis on a fast compiler and a practical type system.

## How it runs

Compiled to native code or bytecode; garbage-collected; algebraic data types and pattern matching; a module system.

## Security model

- memory-safe (except `Obj.magic` and C stubs)
- opam packages are the supply chain

## Ecosystem

- Jane Street's stack (Base, Core, Async)
- Dune, opam
- Coq/Rocq and the MirageOS unikernel

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| fast compile times and fast code | a small ecosystem and job market |
| a practical type system with modules | tooling is less polished |
| pattern matching and immutability | a different syntax for many |

## Setu beside it

Setu has no OCaml emitter. The plan lists OCaml in tier B of new targets.

Until there is an emitter, Setu reaches this language only through the targets it does have: write the program in Setu and emit the target you actually run.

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
setuc build hello.setu --target js
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
