# erlang

## What it is

A functional language and runtime (1986, Ericsson) built for distributed, fault-tolerant systems: the BEAM VM and OTP.

## How it runs

Compiled to BEAM bytecode; processes with message passing; supervision trees; hot code loading.

## Security model

- memory-safe; process isolation
- the distribution protocol assumes a trusted network unless TLS is configured
- atom exhaustion is a known denial-of-service risk

## Ecosystem

- OTP
- RabbitMQ, WhatsApp (historically)
- Rebar3, Hex

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| battle-tested concurrency and fault tolerance | an unusual syntax |
| hot code upgrades | a small developer pool |
| distribution built in | few modern web tools compared with Elixir |

## Setu beside it

Setu has no Erlang emitter. The plan lists Erlang in tier A of new targets.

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
