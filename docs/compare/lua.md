# lua

## What it is

A small, fast, embeddable scripting language (1993) used inside games, web servers (nginx/OpenResty) and tools.

## How it runs

Interpreted (the reference VM or LuaJIT); garbage-collected; one data structure, the table; C API for embedding.

## Security model

- memory-safe inside the VM
- sandboxing requires removing `os`, `io` and `load` from the environment
- untrusted scripts are a real attack surface

## Ecosystem

- LuaJIT, OpenResty, game engines (Love2D, Roblox, Defold)
- LuaRocks

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| tiny, fast, easy to embed | a tiny standard library |
| a minimal language to learn | no types, no modules in the language |
| the C API | the ecosystem is fragmented by dialect |

## Setu beside it

**Target `lua` — evidence: toolchain-checked.** Emitter: `src/backend/lua/emit.ts`.
- Feature matrix: **9 of 12 probe features emit** — structs report E9901/E9904; enums E9901; `async` E9902.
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
setuc build hello.setu --target lua
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
