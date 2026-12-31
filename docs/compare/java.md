# java

## What it is

A statically typed, object-oriented language on the JVM (Sun/Oracle, 1995). One of the most widely used server languages; also the language of Android.

## How it runs

Compiled to bytecode, then JIT-compiled and run by the JVM (HotSpot). Garbage-collected. Threads are real OS threads; virtual threads (Java 21) make blocking code scale.

## Security model

- Memory-safe: no pointers, bounds checked.
- Deserialisation (`ObjectInputStream`) has a long record of remote-code-execution bugs — never deserialise untrusted bytes.
- XML parsers are XXE-prone unless configured; the classpath is a supply-chain surface (Maven Central).

## Ecosystem

- Web backend: Spring Boot, Jakarta EE, Quarkus, Micronaut
- Databases: JDBC, JPA/Hibernate
- Build: Maven, Gradle
- Android apps

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| the JVM's maturity and the JIT's steady speed | verbose; a large framework stack for small jobs |
| a huge ecosystem of libraries and frameworks | start-up time and memory footprint |
| strong tooling (IDEs, profilers, debuggers) | type erasure makes generics weak at run time |

## Setu beside it

**Target `java` — evidence: toolchain-checked.** Emitter: `src/backend/java/emit.ts`.
- Feature matrix: **9 of 12 probe features emit** — structs and enums report E8981; `match` reports E8982.
- `async fn` is emitted as a virtual thread (`SetuRuntime.spawn`); a `types: "native"` option turns Structs from E8981 into `emits`.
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
setuc build hello.setu --target java
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
