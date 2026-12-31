# solidity

## What it is

A statically typed language (2014) for smart contracts on Ethereum and EVM-compatible chains.

## How it runs

Compiled to EVM bytecode and deployed to a blockchain; every instruction costs gas; state is the chain.

## Security model

- the bug classes are unique: reentrancy, integer overflow (checked since 0.8), access control, front-running
- an immutable contract means a bug is forever
- no audit-grade safety claim is possible

## Ecosystem

- Hardhat, Foundry, Truffle
- OpenZeppelin contracts
- the Ethereum toolchain

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| the dominant smart-contract language | a narrow domain |
| a rich tooling ecosystem | high-stakes bugs |
| well-defined execution (the EVM) | gas costs shape every design |

## Setu beside it

Setu has no Solidity emitter. The plan lists Solidity in tier B, only with an explicit smart-contract security design.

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
