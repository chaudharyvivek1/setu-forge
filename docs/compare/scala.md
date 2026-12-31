# scala

## What it is

A statically typed language on the JVM (2004) that blends object-oriented and functional programming; also compiles to JavaScript and native.

## How it runs

Compiled to JVM bytecode (or Scala.js / Scala Native); garbage-collected; an expressive type system (generics, type classes, givens).

## Security model

- memory-safe on the JVM
- the JVM deserialisation surface applies
- sbt and Maven Central are the supply chain

## Ecosystem

- Akka, Play, http4s, Cats, ZIO
- Apache Spark is written in Scala
- sbt

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| a powerful type system with functional idioms | a complex language and type system |
| the Spark ecosystem | slow compile times |
| JVM compatibility | a smaller job market than Java |

## Setu beside it

Setu has no Scala emitter. The plan lists Scala in tier A of new targets.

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
