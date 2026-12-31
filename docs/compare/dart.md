# dart

## What it is

A statically typed language by Google (2011) with a VM and AOT compiler, best known as the language of Flutter.

## How it runs

JIT in development, AOT-compiled for release; garbage-collected; `async`/`await` and isolates for concurrency.

## Security model

- memory-safe; sound null-safety
- packages from pub.dev are the supply chain

## Ecosystem

- Flutter (UI)
- shelf (server)
- pub.dev

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| one language for mobile, web and desktop (Flutter) | almost only used through Flutter |
| sound null-safety | small server-side ecosystem |
| fast UI rendering | large app binaries |

## Setu beside it

**Target `dart` — evidence: structural-only.** Emitter: `src/backend/dart/emit.ts`.
- Feature matrix: **11 of 12 probe features emit** — `async` reports E8963.
- No Dart toolchain runs in CI: the emitted text is checked structurally.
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
setuc build hello.setu --target dart
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
