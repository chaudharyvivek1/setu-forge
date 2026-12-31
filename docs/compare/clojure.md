# clojure

## What it is

A modern Lisp on the JVM (2007) with immutable data structures and a focus on concurrency.

## How it runs

Compiled to JVM bytecode (and ClojureScript to JavaScript); garbage-collected; persistent data structures; STM and agents.

## Security model

- memory-safe on the JVM
- `eval` and the JVM deserialisation surface apply
- Clojars/Maven Central are the supply chain

## Ecosystem

- Ring, Compojure, re-frame (frontend)
- Leiningen, deps.edn
- Clojars

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| immutability and a REPL-driven workflow | a small community |
| a Lisp: code as data | a different syntax to most |
| JVM library access | start-up time |

## Setu beside it

Setu has no Clojure emitter. The plan lists Clojure in tier B of new targets.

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
