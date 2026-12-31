# fortran

## What it is

A compiled language for numerical and scientific computing (1957), still strong in HPC and legacy scientific code.

## How it runs

Compiled to native code; arrays are first-class; modern Fortran (90+) has modules and derived types.

## Security model

- memory-safe only by the programmer's discipline (bounds checking is an option)
- no package manager in the core language

## Ecosystem

- BLAS/LAPACK, MPI, HDF5
- climate, physics, engineering codes
- fpm (community package manager)

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| fast array maths | an archaic syntax and tooling |
| decades of scientific libraries | weak general-purpose features |
| the language of HPC | a small community |

## Setu beside it

Setu has no Fortran emitter. The plan lists Fortran in tier B of new targets.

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
