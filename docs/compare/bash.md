# bash

## What it is

The Bourne Again SHell — the scripting language of POSIX shells (1989), the glue of every Unix system.

## How it runs

Interpreted by bash; every command is a process; text streams are the data type.

## Security model

- shell injection is the defining risk: quote every expansion
- `set -euo pipefail` is the usual guard
- scripts run with the user's full privileges

## Ecosystem

- POSIX tools: grep, sed, awk, jq
- systemd, cron, CI scripts
- every Unix machine

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| present on every Unix machine | quoting and error handling are notoriously error-prone |
| the shortest path to automate a system | slow, stringly typed |
| pipes compose anything | portability between shells |

## Setu beside it

Setu has no shell emitter. The plan lists Bash in tier A of new targets with strict safety constraints.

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
