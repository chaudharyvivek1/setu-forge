# wasm

## What it is

WebAssembly — a portable binary instruction format (2017) that runs in browsers, in WASI hosts and as an embedding target for other languages.

## How it runs

A stack machine executed by the host's WebAssembly engine (V8, SpiderMonkey, wasmtime). Linear memory; sandboxed by the host; imports/exports form the interface.

## Security model

- sandboxed by design: no ambient file or network access unless the host grants it
- linear memory is bounds-checked by the engine
- the host's imports are the trust boundary

## Ecosystem

- browsers, WASI, wasmtime, wasmer
- compilers from Rust, C/C++, Go, and Setu

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| portable, sandboxed, near-native speed | a low-level target: you do not write it by hand |
| runs in every browser | no GC in the core spec (GC is an extension) |
| a clear, small spec | limited I/O without WASI |

## Setu beside it

**Target `wasm` — evidence: toolchain-checked.** Emitter: `src/backend/wasm/emit.ts`.
- Feature matrix: **5 of 12 probe features emit** — literals, closures, loops, enums, match, Option/Result and generics report E8942/E8945/E8947/E8949/E8941.
- Emits the WebAssembly text format (.wat); the backends workflow assembles one fixture with wat2wasm.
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
setuc build hello.setu --target wasm
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
