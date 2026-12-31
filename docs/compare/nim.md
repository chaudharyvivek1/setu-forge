# nim

## What it is

A statically typed, compiled language (2008) with a Python-like syntax, compiling to C, C++, JavaScript and native code.

## How it runs

Compiled to C/C++/JS then to native; garbage-collected (or ARC/ORC); generics and macros.

## Security model

- memory-safe by default; `ptr`/`cast` are the escape hatches
- the Nimble package manager is the supply chain

## Ecosystem

- Nimble
- web: Jester, karax
- small but active community

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| Python-like syntax with native speed | a small ecosystem |
| macro system | tooling and documentation gaps |
| easy C interop | the community is small |

## Setu beside it

Setu has no Nim emitter. The plan lists Nim in tier C of new targets.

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
