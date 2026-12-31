# r

## What it is

A language for statistics and data analysis (1993), with vectors and data frames as first-class values.

## How it runs

Interpreted; garbage-collected; vectorised operations; packages from CRAN.

## Security model

- memory-safe
- `eval(parse(...))` and untrusted R scripts are the classic risk
- CRAN packages are the supply chain

## Ecosystem

- tidyverse, ggplot2, data.table
- RStudio, Quarto
- CRAN

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| the statistics and visualisation ecosystem | slow for general programming |
| data frames and vectorised maths | an unusual scoping model |
| a language made for analysts | weak for systems work |

## Setu beside it

Setu has no R emitter. The plan lists R in tier A of new targets.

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
