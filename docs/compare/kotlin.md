# kotlin

## What it is

A statically typed language for the JVM (JetBrains, 2011), now the preferred language for Android; also compiles to JavaScript and native.

## How it runs

Compiled to JVM bytecode (or JS / native); garbage-collected; coroutines for concurrency; null-safety is in the type system.

## Security model

- memory-safe on the JVM
- null-safety removes the NullPointerException class at compile time
- the JVM deserialisation surface applies

## Ecosystem

- Android, Jetpack Compose
- Ktor, Spring Boot
- Gradle

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| null-safety and concise syntax over the JVM | the JVM's start-up and memory |
| coroutines | the Android ecosystem is its centre of gravity |
| interoperates with Java | build times |

## Setu beside it

**Target `kotlin` — evidence: structural-only.** Emitter: `src/backend/kotlin/emit.ts`.
- Feature matrix: **12 of 12 probe features emit** — none of the 12 probes report a diagnostic.
- No Kotlin toolchain runs in CI: the emitted text is checked structurally. `async fn` becomes a `suspend fun`.
- Generics are emitted with the type parameter erased (except on ts); an `effect` clause is dropped.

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
setuc build hello.setu --target kotlin
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
