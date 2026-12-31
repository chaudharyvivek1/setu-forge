# cs

## What it is

C# — a statically typed, object-oriented language on the .NET runtime (Microsoft, 2000), used for web backends, desktop, games (Unity) and services.

## How it runs

Compiled to IL, JIT-compiled by the CLR, garbage-collected. `async`/`await` is built into the language; LINQ is the query layer.

## Security model

- Memory-safe; `unsafe` blocks exist
- deserialisation and reflection are the classic risks
- NuGet is the package supply chain

## Ecosystem

- ASP.NET Core, Blazor
- Entity Framework
- Unity
- NuGet

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| a large, coherent language and framework stack | the .NET runtime is the whole platform |
| async/await and LINQ | the ecosystem is Microsoft-centred |
| good tooling (Visual Studio, Rider) | heavier than a single binary |

## Setu beside it

**Target `cs` — evidence: toolchain-checked.** Emitter: `src/backend/cs/emit.ts`.
- Feature matrix: **12 of 12 probe features emit** — none of the 12 probes report a diagnostic.
- `async fn` is emitted as a native async function.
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
setuc build hello.setu --target cs
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
