# julia

## What it is

A dynamically typed, JIT-compiled language (2012) for numerical and scientific computing, with multiple dispatch at its centre.

## How it runs

Compiled at run time through LLVM (JIT); garbage-collected; multiple dispatch selects methods; arrays and broadcasting are the idioms.

## Security model

- memory-safe
- native code and C libraries (FFI) are where the risk is
- the package registry (General) is the supply chain

## Ecosystem

- DifferentialEquations.jl, Flux.jl, Plots.jl
- the Pkg manager
- Jupyter

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| speed close to C for numerical code | compile-time latency (time to first plot) |
| multiple dispatch and a rich maths syntax | a smaller ecosystem than Python |
| a growing scientific ecosystem | tooling is less mature |

## Setu beside it

Setu has no Julia emitter. The plan lists Julia in tier A of new targets.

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
