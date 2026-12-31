# SIR and the verifier

## What SIR is

The compiler's own intermediate representation: **84 opcodes** (`src/sir/instructions.ts`), blocks
and terminators, a typed value model. `src/sir/lower.ts` lowers HIR to SIR.

## The verifier

`src/sir/verify.ts` checks the invariants every module must hold before a backend sees it —
14 checks, `SIR-E001` … `SIR-E014` (block termination, instruction after a terminator, operand
shape and type, result type, and the rest).

## Seeing it

```sh
setuc sir file.setu                       # SIR text
setuc sir file.setu --verify              # run the verifier (default)
setuc sir file.setu --passes dce,cse      # run named passes in order
setuc sir file.setu --format json         # SIR text, passes run, diagnostics
```

## See also

- [How the compiler works](../compiler.html) · [Passes](compiler-passes.html)

