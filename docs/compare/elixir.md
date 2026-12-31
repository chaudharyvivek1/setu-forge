# elixir

## What it is

A dynamic, functional language on the BEAM (2011) built around processes and fault tolerance; the language of Phoenix.

## How it runs

Compiled to BEAM bytecode; lightweight processes with message passing; supervisors restart what fails; immutable data.

## Security model

- memory-safe
- the BEAM isolates processes
- Erlang term deserialisation and atoms are the classic risks
- Hex packages are the supply chain

## Ecosystem

- Phoenix (web), LiveView
- Ecto (databases)
- Mix, Hex

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| fault tolerance and concurrency built in (OTP) | a smaller ecosystem |
| LiveView: real-time UI without a JavaScript layer | the BEAM's model is different from the mainstream |
| an enjoyable, consistent language | not the fastest for number crunching |

## Setu beside it

Setu has no Elixir emitter. The plan lists Elixir in tier A of new targets.

Until there is an emitter, Setu reaches this language only through the targets it does have: write the program in Setu and emit the target you actually run.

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
setuc build hello.setu --target js
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) · [Compare](../compare-index.html)
