# perl

## What it is

A dynamic language (1987) famous for text processing, regular expressions and the glue of early web CGI.

## How it runs

Interpreted; garbage-collected; sigils on variables; regular expressions built into the syntax.

## Security model

- taint mode exists but is rarely used
- `eval` and string-built queries are the classic risks
- CPAN is a huge supply chain

## Ecosystem

- CPAN
- text processing and bioinformatics
- legacy web systems

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| unmatched text processing and regex | a famously cryptic syntax |
| CPAN's breadth | a declining ecosystem |
| present on most Unix systems | weak for modern application work |

## Setu beside it

Setu has no Perl emitter. The plan lists Perl in tier B of new targets.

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
