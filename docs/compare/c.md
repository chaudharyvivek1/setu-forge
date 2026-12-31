# c

## What it is

C — the portable systems language (1972) that most operating systems and runtimes are written in.

## How it runs

Compiled to native code; manual memory (`malloc`/`free`); no classes, no generics, no bounds checks. The C ABI is the lingua franca of FFI.

## Security model

- the classic memory-safety vulnerability classes live here: overflow, use-after-free, format strings
- the compiler assumes the program has no undefined behaviour
- every dependency is a vendored copy or a package manager of choice

## Ecosystem

- POSIX, libc
- embedded and kernel code
- the ABI every other language calls through

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| portable, minimal, predictable | no memory safety |
| every platform has a C compiler | no generics, no modules, a weak type system |
| the FFI boundary of the world | manual build tooling |

## Setu beside it

Setu has no C emitter today. The plan lists C in tier A of new targets; nothing is implemented.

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
