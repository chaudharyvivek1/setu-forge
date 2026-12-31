# Contracts

## What exists

`src/contracts/check.ts` and `src/contracts/obligations.ts` — the contract checker and the proof
obligations of the design (requires / ensures / invariants).

## What does not exist

The AST has no `requires`/`ensures` syntax yet (recorded 2026-12-27): contracts are a checker
with no source form to attach to. The plan's contract pages are specification only.

## See also

- [How the compiler works](../compiler.html)

