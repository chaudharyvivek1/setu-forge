# go

## What it is

A statically typed, compiled language from Google (2009) built for simple concurrency and fast builds.

## How it runs

Compiled to a native binary; garbage-collected; goroutines and channels are the concurrency model. `go build` produces one static binary.

## Security model

- Memory-safe (bounds checked, no pointer arithmetic in safe Go)
- data races are possible and are found by the race detector, not the compiler
- module supply chain (proxy.golang.org)

## Ecosystem

- net/http and the standard library; Gin, Echo, Fiber
- databases: database/sql, GORM
- Docker and Kubernetes are written in Go

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| simple language, fast compile, one binary to ship | no generics until 1.18, and they are still limited |
| goroutines make concurrency approachable | error handling is verbose (`if err != nil`) |
| a strong standard library | no enums or pattern matching |

## Setu beside it

**Target `go` — evidence: toolchain-checked.** Emitter: `src/backend/go/emit.ts`.
- Feature matrix: **8 of 12 probe features emit** — structs report E8991/E8994; enums E8991; `match` and `async` E8992.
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
setuc build hello.setu --target go
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
