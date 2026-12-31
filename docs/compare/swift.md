# swift

## What it is

Apple's compiled language (2014) for iOS, macOS and server-side Swift: static typing, optionals, value types.

## How it runs

Compiled through LLVM; ARC (automatic reference counting) manages memory; `async`/`await` and actors for concurrency.

## Security model

- memory-safe (ARC, bounds checked)
- `unsafe` pointers exist behind `Unsafe*` types
- SwiftPM is the package manager

## Ecosystem

- SwiftUI, UIKit
- Vapor (server)
- SwiftPM

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| safe defaults: optionals, value types, ARC | mostly an Apple-platform language |
| fast, native, good for Apple platforms | small server ecosystem |
| modern concurrency (async/await, actors) | toolchain is tied to the platform |

## Setu beside it

**Target `swift` — evidence: toolchain-checked.** Emitter: `src/backend/swift/emit.ts`.
- Feature matrix: **10 of 12 probe features emit** — enums report E9401; `async` E9402.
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
setuc build hello.setu --target swift
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
