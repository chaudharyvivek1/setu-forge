# ruby

## What it is

A dynamic, interpreted language (1995) designed for programmer happiness, best known through Ruby on Rails.

## How it runs

Interpreted (MRI, YJIT, JRuby); garbage-collected; everything is an object; blocks and mixins are the idioms.

## Security model

- memory-safe
- `eval` and `send` on untrusted input
- the gem supply chain; Rails has had its share of deserialisation bugs

## Ecosystem

- Rails, Sinatra
- ActiveRecord
- RubyGems, Bundler

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| readable, expressive syntax | slow compared with compiled languages |
| Rails: a complete web framework | the ecosystem is centred on Rails |
| a strong testing culture (RSpec, Minitest) | dynamic typing: errors at run time |

## Setu beside it

**Target `ruby` — evidence: toolchain-checked.** Emitter: `src/backend/ruby/emit.ts`.
- Feature matrix: **11 of 12 probe features emit** — `async` reports E9802.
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
setuc build hello.setu --target ruby
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
