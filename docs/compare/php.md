# php

## What it is

A language built for the web (1995): embeddable in HTML, running on the request/response model, the backbone of a large share of the web.

## How it runs

Interpreted (Zend engine, with a JIT in PHP 8); garbage-collected; request-scoped by default; FPM/CLI workers.

## Security model

- memory-safe
- the classic web bugs are PHP's: SQL injection, XSS, file inclusion
- Composer packages are the supply chain

## Ecosystem

- Laravel, Symfony, WordPress
- PDO/MySQL
- Composer

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| deployed on nearly every shared host | an inconsistent standard library |
| a very large web ecosystem (Laravel, WordPress) | the legacy of older versions |
| fast to build CRUD apps | weak typing unless strict types are enabled |

## Setu beside it

**Target `php` — evidence: toolchain-checked.** Emitter: `src/backend/php/emit.ts`.
- Feature matrix: **11 of 12 probe features emit** — `async` reports E9702.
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
setuc build hello.setu --target php
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
