# powershell

## What it is

Microsoft's cross-platform shell and scripting language (2006), built on .NET with objects instead of text streams.

## How it runs

Interpreted by the PowerShell runtime on .NET; cmdlets return objects; the pipeline passes objects.

## Security model

- execution policy and signed scripts are the guard rails
- the PowerShell gallery is a supply chain
- runs with the user's privileges

## Ecosystem

- Windows administration, Azure, Exchange
- cmdlets and modules
- PowerShell Gallery

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| object pipelines and a real .NET runtime | verbose |
| the administration language of Windows | Windows-centric |
| cross-platform since PowerShell Core | an unusual syntax |

## Setu beside it

Setu has no PowerShell emitter. The plan lists PowerShell in tier A of new targets.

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
