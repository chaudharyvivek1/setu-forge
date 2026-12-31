# haskell

## What it is

A purely functional, lazily evaluated, statically typed language (1990), known for its type system and monads.

## How it runs

Compiled (GHC) to native code; garbage-collected; laziness is the default; a very strong type system (type classes, GADTs).

## Security model

- memory-safe
- laziness can leak space
- Hackage packages are the supply chain

## Ecosystem

- GHC, Cabal, Stack
- Yesod, Servant (web)
- QuickCheck

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| a type system that catches a lot at compile time | a steep learning curve |
| purity and laziness | a small job market |
| concurrency (STM) | space leaks and a different mental model |

## Setu beside it

Setu has no Haskell emitter. The plan lists Haskell in tier B of new targets.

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
